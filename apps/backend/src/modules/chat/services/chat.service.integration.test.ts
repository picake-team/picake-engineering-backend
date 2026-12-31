import { describe, expect, it, vi } from "vitest";
import { BadRequestException, ForbiddenException } from "@nestjs/common";

import { ChatService } from "@apps/backend/modules/chat/services/chat.service";
import { ChatAdminService } from "@apps/backend/modules/chat/services/chat-admin.service";
import { ChatCleanupService } from "@apps/backend/modules/chat/services/chat-cleanup.service";
import type { ChatNotifyService } from "@apps/backend/modules/chat/services/chat-notify.service";
import type { OpsAlertService } from "@apps/backend/modules/ops-alert/ops-alert.service";
import type { UploadService } from "@apps/backend/modules/upload/upload.service";
import {
  CHAT_ERROR_MESSAGES,
  CHAT_HIDDEN_PREVIEW,
  CHAT_RULES_VERSION,
} from "@apps/backend/modules/chat/constants/chat.constants";
import { getAllowedUploadUrlPrefixes } from "@apps/backend/modules/upload/utils/upload-url.util";
import { OrderStatus } from "@apps/backend/modules/order/constants/order.constants";
import { getTestPrisma } from "@apps/backend/test/integration/db";
import {
  createTestConsumer,
  createTestOrder,
  createTestProduct,
  createTestSeller,
  createTestStore,
} from "@apps/backend/test/integration/factories";

/**
 * 채팅(기획 I-11) 1단계를 실제 Postgres로 확인한다:
 * 규칙 동의, 첫 글에 방 만들기(한 쌍에 하나), 다시 보내기 한 번만, 카드,
 * 가게 쓰기 규칙(30일·픽업 전 예약), 차단, 거르기, 안 읽음, 신고·가리기, 손님 탈퇴, 가게 떠남.
 */
describe("채팅 (integration)", () => {
  let seq = 0;
  const cid = () => `client-${Date.now()}-${++seq}`;
  const photo = () =>
    `${getAllowedUploadUrlPrefixes()[0] ?? "https://cdn.example.com/"}uploads/chat-${seq}.jpg`;

  async function build() {
    const prisma = getTestPrisma();
    const afterMessage = vi.fn().mockResolvedValue(undefined);
    const afterRead = vi.fn().mockResolvedValue(undefined);
    const notifyChatReport = vi.fn().mockResolvedValue(undefined);
    const chat = new ChatService(
      prisma,
      { afterMessage, afterRead } as unknown as ChatNotifyService,
      { notifyChatReport } as unknown as OpsAlertService,
    );
    const admin = new ChatAdminService(prisma);
    const deleteFilesByUrl = vi.fn().mockResolvedValue(0);
    const cleanup = new ChatCleanupService(prisma, {
      deleteFilesByUrl,
    } as unknown as UploadService);
    const seller = await createTestSeller(prisma);
    const store = await createTestStore(prisma, seller.id, { name: "구름베이커리" });
    const consumer = await createTestConsumer(prisma, { nickname: "달콤한_마카롱_1234" });
    return {
      prisma,
      chat,
      admin,
      cleanup,
      seller,
      store,
      consumer,
      afterMessage,
      afterRead,
      notifyChatReport,
      deleteFilesByUrl,
    };
  }

  it("규칙에 동의해야 보낼 수 있고, 첫 글에 방이 생기며 같은 가게는 같은 방", async () => {
    const { chat, prisma, consumer, store, afterMessage } = await build();
    await expect(
      chat.startForConsumer(consumer.id, {
        storeId: store.id,
        clientId: cid(),
        text: "안녕하세요",
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(await prisma.chatThread.count({ where: { consumerId: consumer.id } })).toBe(0);

    await chat.agreeRules("CONSUMER", consumer.id, CHAT_RULES_VERSION);
    const a = await chat.startForConsumer(consumer.id, {
      storeId: store.id,
      clientId: cid(),
      text: "초코 시트로 바꿀 수 있나요?",
    });
    const b = await chat.startForConsumer(consumer.id, {
      storeId: store.id,
      clientId: cid(),
      text: "한 가지 더요",
    });
    expect(b.threadId).toBe(a.threadId);
    expect(await prisma.chatThread.count({ where: { consumerId: consumer.id } })).toBe(1);
    expect(afterMessage).toHaveBeenCalledTimes(2);

    const list = await chat.listForConsumer(consumer.id, {});
    expect(list.threads).toHaveLength(1);
    expect(list.threads[0].title).toBe("구름베이커리");
    expect(list.threads[0].lastMessagePreview).toBe("한 가지 더요");
  });

  it("같은 순간 상대가 쓴 더 새 글이 먼저 적혔으면 마지막 글·안 읽음을 덮지 않는다(12-23 검토)", async () => {
    const { chat, prisma, consumer, store } = await build();
    await chat.agreeRules("CONSUMER", consumer.id, CHAT_RULES_VERSION);
    const { threadId } = await chat.startForConsumer(consumer.id, {
      storeId: store.id,
      clientId: cid(),
      text: "안녕하세요",
    });
    // 사장님 글이 1분 뒤 시각으로 이미 적혀 있다(손님 글보다 새 글)
    const later = new Date(Date.now() + 60_000);
    await prisma.chatThread.update({
      where: { id: threadId },
      data: {
        lastMessageAt: later,
        lastMessageSender: "SHOP",
        lastMessagePreview: "사장님 새 글",
        shopLockedAt: new Date(),
      },
    });
    await chat.sendForConsumer(consumer.id, threadId, { clientId: cid(), text: "먼저 쓴 글" });

    const row = await prisma.chatThread.findUniqueOrThrow({ where: { id: threadId } });
    expect(row).toMatchObject({
      lastMessageAt: later,
      lastMessageSender: "SHOP",
      lastMessagePreview: "사장님 새 글",
      shopLockedAt: null,
    });
    // 손님은 사장님 새 글을 아직 안 읽었다
    expect(row.consumerReadAt!.getTime()).toBeLessThan(later.getTime());
    expect((await chat.listForConsumer(consumer.id, {})).threads[0].unread).toBe(true);
  });

  // 12-23: 미리보기(40자)를 자르는 자리에 이모지가 걸리면 반쪽 글자가 남아 DB가 받지 않았다 — 글은 저장됐는데 보낸 쪽은
  // "보내지 못했어요"가 되풀이되고 가게에는 알림이 가지 않았다
  it("미리보기를 자르는 자리에 이모지가 있어도 보내지고 알림이 간다", async () => {
    const { chat, consumer, store, afterMessage } = await build();
    await chat.agreeRules("CONSUMER", consumer.id, CHAT_RULES_VERSION);
    const text = `${"가".repeat(39)}🎂 케이크 문의드려요`;
    await chat.startForConsumer(consumer.id, { storeId: store.id, clientId: cid(), text });
    expect(afterMessage).toHaveBeenCalledTimes(1);
    const [thread] = (await chat.listForConsumer(consumer.id, {})).threads;
    expect(thread.lastMessagePreview).toBe(`${"가".repeat(39)}…`);
  });

  it("채팅 문의를 끈 가게(I-01): 새 문의는 막고, 주문에서 연 대화·이미 있는 대화는 된다", async () => {
    const { chat, prisma, consumer, store } = await build();
    await chat.agreeRules("CONSUMER", consumer.id, CHAT_RULES_VERSION);
    const other = await createTestConsumer(prisma, { nickname: "다른_손님_5678" });
    await chat.agreeRules("CONSUMER", other.id, CHAT_RULES_VERSION);
    const product = await createTestProduct(prisma, store.id, { name: "견적 케이크" });

    // 끄기 전에 대화를 연 손님
    const before = await chat.startForConsumer(consumer.id, {
      storeId: store.id,
      clientId: cid(),
      text: "먼저 물어볼게요",
    });
    await prisma.store.update({ where: { id: store.id }, data: { chatInquiryVisible: false } });

    // 새 손님의 상품 화면·가게 화면 문의는 막힌다
    await expect(
      chat.startForConsumer(other.id, {
        storeId: store.id,
        productId: product.id,
        clientId: cid(),
        text: "문의요",
      }),
    ).rejects.toThrow(CHAT_ERROR_MESSAGES.INQUIRY_OFF);
    expect(await prisma.chatThread.count({ where: { consumerId: other.id } })).toBe(0);

    // 이미 있는 대화는 계속된다
    const again = await chat.startForConsumer(consumer.id, {
      storeId: store.id,
      clientId: cid(),
      text: "한 번 더요",
    });
    expect(again.threadId).toBe(before.threadId);

    // 예약한 손님은 주문 화면에서 연다
    const order = await createTestOrder(
      prisma,
      { consumerId: other.id, productId: product.id, storeId: store.id },
      { orderStatus: OrderStatus.PAYMENT_PENDING },
    );
    const fromOrder = await chat.startForConsumer(other.id, {
      storeId: store.id,
      orderId: order.id,
      clientId: cid(),
      text: "입금했어요",
    });
    expect(fromOrder.threadId).toBeTruthy();
  });

  it("상품 카드 가격: 추가금이 있거나 견적 받기 상품이면 물결(~), 없으면 딱 그 값(I-01)", async () => {
    const { chat, prisma, consumer, store } = await build();
    await chat.agreeRules("CONSUMER", consumer.id, CHAT_RULES_VERSION);
    const withExtra = await createTestProduct(prisma, store.id, {
      name: "크기 여러 개",
      salePrice: 35000,
      cakeSizeOptions: [
        { id: "s1", displayName: "도시락", lengthCm: 10, price: 0, visible: "ENABLE" },
        { id: "s2", displayName: "1호", lengthCm: 15, price: 10000, visible: "ENABLE" },
      ],
    });
    const r = await chat.startForConsumer(consumer.id, {
      storeId: store.id,
      productId: withExtra.id,
      clientId: cid(),
      text: "문의요",
    });
    expect(r.messages.find((m) => m.card)?.card?.subtitle).toBe("35,000원~");
  });

  it("동시에 첫 글을 두 번 보내도 방은 하나", async () => {
    const { chat, prisma, consumer, store } = await build();
    await chat.agreeRules("CONSUMER", consumer.id, CHAT_RULES_VERSION);
    const [x, y] = await Promise.all([
      chat.startForConsumer(consumer.id, { storeId: store.id, clientId: cid(), text: "하나" }),
      chat.startForConsumer(consumer.id, { storeId: store.id, clientId: cid(), text: "둘" }),
    ]);
    expect(x.threadId).toBe(y.threadId);
    expect(await prisma.chatThread.count({ where: { consumerId: consumer.id } })).toBe(1);
  });

  it("보내기는 알림(휴대폰 알림)이 끝날 때까지 기다리지 않는다(FCM이 느리면 같은 글이 실패로도 보여서, 12-23)", async () => {
    const { chat, consumer, store, afterMessage } = await build();
    await chat.agreeRules("CONSUMER", consumer.id, CHAT_RULES_VERSION);
    afterMessage.mockReturnValue(new Promise<void>(() => undefined));

    const result = await Promise.race([
      chat
        .startForConsumer(consumer.id, { storeId: store.id, clientId: cid(), text: "안녕하세요" })
        .then(() => "done"),
      new Promise((resolve) => setTimeout(() => resolve("waited"), 1000)),
    ]);

    expect(result).toBe("done");
    expect(afterMessage).toHaveBeenCalledTimes(1);
  });

  it("같은 clientId로 다시 보내면 한 번만 저장(알림도 한 번)", async () => {
    const { chat, prisma, consumer, store, afterMessage } = await build();
    await chat.agreeRules("CONSUMER", consumer.id, CHAT_RULES_VERSION);
    const id = cid();
    const first = await chat.startForConsumer(consumer.id, {
      storeId: store.id,
      clientId: id,
      text: "안녕하세요",
    });
    const again = await chat.sendForConsumer(consumer.id, first.threadId, {
      clientId: id,
      text: "안녕하세요",
    });
    expect(again.messages[0].id).toBe(first.messages[0].id);
    expect(await prisma.chatMessage.count({ where: { threadId: first.threadId } })).toBe(1);
    expect(afterMessage).toHaveBeenCalledTimes(1);
  });

  it("상품·주문에서 열면 카드가 글 앞에 한 번만 붙고, 주문 카드는 지금 상태를 보여 준다", async () => {
    const { chat, prisma, consumer, store } = await build();
    await chat.agreeRules("CONSUMER", consumer.id, CHAT_RULES_VERSION);
    const product = await createTestProduct(prisma, store.id, {
      name: "곰돌이 케이크",
      salePrice: 52000,
    });
    const order = await createTestOrder(
      prisma,
      { consumerId: consumer.id, productId: product.id, storeId: store.id },
      {
        productName: "곰돌이 케이크",
        pickupDate: new Date("2026-12-24T15:00:00+09:00"),
      },
    );
    const r1 = await chat.startForConsumer(consumer.id, {
      storeId: store.id,
      productId: product.id,
      clientId: cid(),
      text: "이 상품 문의요",
    });
    expect(r1.messages.map((m) => m.kind)).toEqual(["PRODUCT", "TEXT"]);
    expect(r1.messages[0].card).toMatchObject({
      type: "PRODUCT",
      title: "곰돌이 케이크",
      subtitle: "52,000원",
      available: true,
    });
    const r2 = await chat.startForConsumer(consumer.id, {
      storeId: store.id,
      productId: product.id,
      clientId: cid(),
      text: "또 문의",
    });
    expect(r2.messages.map((m) => m.kind)).toEqual(["TEXT"]);

    const r3 = await chat.startForConsumer(consumer.id, {
      storeId: store.id,
      orderId: order.id,
      clientId: cid(),
      text: "픽업 시간 바꿀 수 있나요",
    });
    expect(r3.messages[0].card).toMatchObject({
      type: "ORDER",
      orderStatus: OrderStatus.RESERVATION_REQUESTED,
    });
    expect(r3.messages[0].card?.subtitle).toContain("12월 24일");
    await prisma.order.update({
      where: { id: order.id },
      data: { orderStatus: OrderStatus.CONFIRMED },
    });
    const msgs = await chat.messagesForConsumer(consumer.id, r1.threadId, {});
    const orderCard = msgs.messages.find((m) => m.kind === "ORDER");
    expect(orderCard?.card?.orderStatus).toBe(OrderStatus.CONFIRMED);
  });

  it("사장님이 정지되면 그 가게 상품 카드는 예약할 수 없는 카드로 보인다(상품 상세의 판매중지와 같게, 12-23)", async () => {
    const { chat, prisma, consumer, seller, store } = await build();
    await chat.agreeRules("CONSUMER", consumer.id, CHAT_RULES_VERSION);
    const product = await createTestProduct(prisma, store.id, { name: "곰돌이 케이크" });
    const started = await chat.startForConsumer(consumer.id, {
      storeId: store.id,
      productId: product.id,
      clientId: cid(),
      text: "이 상품 문의요",
    });
    expect(started.messages[0].card?.available).toBe(true);

    await prisma.seller.update({ where: { id: seller.id }, data: { isActive: false } });
    const msgs = await chat.messagesForConsumer(consumer.id, started.threadId, {});
    expect(msgs.messages.find((m) => m.kind === "PRODUCT")?.card?.available).toBe(false);
  });

  it("남의 주문·다른 가게 상품으로는 카드를 못 붙인다", async () => {
    const { chat, prisma, consumer, store, seller } = await build();
    await chat.agreeRules("CONSUMER", consumer.id, CHAT_RULES_VERSION);
    const other = await createTestConsumer(prisma);
    const otherStore = await createTestStore(prisma, seller.id, {
      name: "다른 가게",
      businessNo: `000-00-${Date.now() % 100000}`,
    });
    const product = await createTestProduct(prisma, otherStore.id);
    const order = await createTestOrder(prisma, {
      consumerId: other.id,
      productId: product.id,
      storeId: store.id,
    });
    await expect(
      chat.startForConsumer(consumer.id, {
        storeId: store.id,
        productId: product.id,
        clientId: cid(),
        text: "x",
      }),
    ).rejects.toThrow();
    await expect(
      chat.startForConsumer(consumer.id, {
        storeId: store.id,
        orderId: order.id,
        clientId: cid(),
        text: "x",
      }),
    ).rejects.toThrow();
  });

  it("가게 쓰기 규칙: 손님이 쓴 뒤 30일 안에만, 넘으면 잠기고 손님이 다시 쓰면 풀림", async () => {
    const { chat, prisma, consumer, store, seller } = await build();
    await chat.agreeRules("CONSUMER", consumer.id, CHAT_RULES_VERSION);
    await chat.agreeRules("SELLER", seller.id, CHAT_RULES_VERSION);
    const r = await chat.startForConsumer(consumer.id, {
      storeId: store.id,
      clientId: cid(),
      text: "문의요",
    });
    const sent = await chat.sendForStore(seller.id, store.id, r.threadId, {
      clientId: cid(),
      text: "네 가능해요",
    });
    expect(sent.messages[0].mine).toBe(true);

    await prisma.chatThread.update({
      where: { id: r.threadId },
      data: { lastConsumerMessageAt: new Date(Date.now() - 31 * 24 * 3600 * 1000) },
    });
    await expect(
      chat.sendForStore(seller.id, store.id, r.threadId, {
        clientId: cid(),
        text: "할인 행사 안내",
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    const detail = await chat.threadForStore(seller.id, store.id, r.threadId);
    expect(detail.write).toEqual({ ok: false, message: CHAT_ERROR_MESSAGES.SHOP_LOCKED });

    await chat.sendForConsumer(consumer.id, r.threadId, { clientId: cid(), text: "다시 문의" });
    await expect(
      chat.sendForStore(seller.id, store.id, r.threadId, { clientId: cid(), text: "답해요" }),
    ).resolves.toBeTruthy();
  });

  it("사장님이 먼저: 픽업 전 예약이 있으면 주문 카드와 함께 열 수 있고, 끝난 주문이면 못 연다", async () => {
    const { chat, prisma, consumer, store, seller, afterRead } = await build();
    await chat.agreeRules("SELLER", seller.id, CHAT_RULES_VERSION);
    const product = await createTestProduct(prisma, store.id);
    const done = await createTestOrder(
      prisma,
      { consumerId: consumer.id, productId: product.id, storeId: store.id },
      {
        orderStatus: OrderStatus.PICKUP_COMPLETED,
      },
    );
    const before = await chat.byOrderForStore(seller.id, store.id, done.id);
    expect(before.threadId).toBeNull();
    expect(before.write.ok).toBe(false);
    await expect(
      chat.startFromOrderForStore(seller.id, store.id, done.id, {
        clientId: cid(),
        text: "안녕하세요",
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);

    const active = await createTestOrder(
      prisma,
      { consumerId: consumer.id, productId: product.id, storeId: store.id },
      {
        orderStatus: OrderStatus.CONFIRMED,
        productName: "레터링 케이크",
      },
    );
    const r = await chat.startFromOrderForStore(seller.id, store.id, active.id, {
      clientId: cid(),
      text: "레터링 문구 확인 부탁드려요",
    });
    expect(r.messages.map((m) => m.kind)).toEqual(["ORDER", "TEXT"]);
    const consumerView = await chat.listForConsumer(consumer.id, {});
    expect(consumerView.threads[0].unread).toBe(true);
    expect((await chat.unreadForConsumer(consumer.id)).unreadThreads).toBe(1);
    // 손님이 읽으면 안 읽음이 사라진다
    await chat.messagesForConsumer(consumer.id, r.threadId, { markRead: true });
    expect((await chat.unreadForConsumer(consumer.id)).unreadThreads).toBe(0);
    // 읽음이 바뀌면 사장님 화면에 신호 한 번(새로 읽을 글이 없으면 다시 보내지 않음)
    expect(afterRead).toHaveBeenCalledTimes(1);
    expect(afterRead).toHaveBeenCalledWith({ threadId: r.threadId, reader: "CONSUMER" });
    await chat.messagesForConsumer(consumer.id, r.threadId, { markRead: true });
    expect(afterRead).toHaveBeenCalledTimes(1);
  });

  it("차단하면 상대는 못 보내고, 풀면 다시 된다", async () => {
    const { chat, consumer, store, seller } = await build();
    await chat.agreeRules("CONSUMER", consumer.id, CHAT_RULES_VERSION);
    await chat.agreeRules("SELLER", seller.id, CHAT_RULES_VERSION);
    const r = await chat.startForConsumer(consumer.id, {
      storeId: store.id,
      clientId: cid(),
      text: "문의",
    });
    await chat.setConsumerFlag(consumer.id, r.threadId, "block", true);
    await expect(
      chat.sendForStore(seller.id, store.id, r.threadId, { clientId: cid(), text: "답" }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await chat.setConsumerFlag(consumer.id, r.threadId, "block", false);
    await chat.setStoreFlag(seller.id, store.id, r.threadId, "block", true);
    await expect(
      chat.sendForConsumer(consumer.id, r.threadId, { clientId: cid(), text: "또" }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    const shopSide = await chat.threadForStore(seller.id, store.id, r.threadId);
    expect(shopSide.blockedByMe).toBe(true);
    // 차단한 쪽에는 푸는 법을, 차단당한 쪽에는 차단 사실을 알리지 않는 글을 준다
    expect(shopSide.write.message).toBe(CHAT_ERROR_MESSAGES.BLOCKED_BY_ME);
    const consumerSide = await chat.threadForConsumer(consumer.id, r.threadId);
    expect(consumerSide.write.message).toBe(CHAT_ERROR_MESSAGES.CANNOT_SEND);
  });

  it("욕설은 가려서 보이고, 신고하면 운영자 알림 → 관리자에서 원문 확인·가리기(열람 기록)", async () => {
    const { chat, admin, prisma, consumer, store, seller, notifyChatReport } = await build();
    await chat.agreeRules("CONSUMER", consumer.id, CHAT_RULES_VERSION);
    const r = await chat.startForConsumer(consumer.id, {
      storeId: store.id,
      clientId: cid(),
      text: "아 씨발 언제 돼요",
    });
    expect(r.messages[0].text).toBe("아 ●● 언제 돼요");
    const shopView = await chat.messagesForStore(seller.id, store.id, r.threadId, {});
    expect(shopView.messages[0].text).toBe("아 ●● 언제 돼요");

    const rep = await chat.reportForStore(seller.id, store.id, r.threadId, {
      reason: "ABUSE",
      messageId: r.messages[0].id,
    });
    expect(notifyChatReport).toHaveBeenCalledWith(
      expect.objectContaining({ id: rep.reportId, reason: "ABUSE", reporter: "SHOP" }),
    );

    const detail = await admin.getReport("admin-1", rep.reportId);
    expect(detail.messages[0].text).toBe("아 씨발 언제 돼요");
    expect(await prisma.chatAccessLog.count({ where: { reportId: rep.reportId } })).toBe(1);

    await admin.resolveReport("admin-1", rep.reportId, { action: "HIDE_MESSAGE" });
    const after = await chat.messagesForConsumer(consumer.id, r.threadId, {});
    expect(after.messages[0]).toMatchObject({ hidden: true, text: null });
    // 가린 글이 마지막 글이면 목록 미리보기에도 남지 않는다(손님·사장님 목록)
    const consumerList = await chat.listForConsumer(consumer.id, {});
    expect(consumerList.threads.find((t) => t.id === r.threadId)?.lastMessagePreview).toBe(
      CHAT_HIDDEN_PREVIEW,
    );
    expect(
      (await admin.listReports({ status: "OPEN" })).reports.find((x) => x.id === rep.reportId),
    ).toBeUndefined();
  });

  it("방 전체 신고는 운영자가 대화에서 고른 메시지만 가린다(다른 방 메시지는 안 바뀜)", async () => {
    const { chat, admin, consumer, store, seller } = await build();
    await chat.agreeRules("CONSUMER", consumer.id, CHAT_RULES_VERSION);
    const r = await chat.startForConsumer(consumer.id, {
      storeId: store.id,
      clientId: cid(),
      text: "광고 링크 보세요",
    });
    const second = await chat.sendForConsumer(consumer.id, r.threadId, {
      clientId: cid(),
      text: "평범한 문의",
    });
    const rep = await chat.reportForStore(seller.id, store.id, r.threadId, { reason: "SPAM" });
    await expect(
      admin.resolveReport("admin-1", rep.reportId, { action: "HIDE_MESSAGE" }),
    ).rejects.toBeInstanceOf(BadRequestException);
    const done = await admin.resolveReport("admin-1", rep.reportId, {
      action: "HIDE_MESSAGE",
      messageIds: [r.messages[0].id, "other-thread-message"],
    });
    expect(done.resolution).toContain("메시지 1개 가림");
    const view = await chat.messagesForConsumer(consumer.id, r.threadId, {});
    expect(view.messages.map((m) => m.hidden)).toEqual([true, false]);
    expect(view.messages[1].id).toBe(second.messages[0].id);
  });

  it("사진은 업로드 주소만, 5장까지", async () => {
    const { chat, consumer, store } = await build();
    await chat.agreeRules("CONSUMER", consumer.id, CHAT_RULES_VERSION);
    await expect(
      chat.startForConsumer(consumer.id, {
        storeId: store.id,
        clientId: cid(),
        imageUrls: ["https://evil.example.com/a.jpg"],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    const r = await chat.startForConsumer(consumer.id, {
      storeId: store.id,
      clientId: cid(),
      imageUrls: [photo()],
    });
    expect(r.messages[0].kind).toBe("IMAGE");
    const list = await chat.listForConsumer(consumer.id, {});
    expect(list.threads[0].lastMessagePreview).toBe("사진을 보냈어요");
  });

  it("사장님 '답할 것'에는 지금 답할 수 있는 방만(차단·탈퇴·30일 지난 방은 빠짐)", async () => {
    const { chat, prisma, consumer, store, seller } = await build();
    await chat.agreeRules("CONSUMER", consumer.id, CHAT_RULES_VERSION);
    const r = await chat.startForConsumer(consumer.id, {
      storeId: store.id,
      clientId: cid(),
      text: "문의",
    });
    const count = async () => (await chat.unreadForStore(seller.id, store.id)).replyNeeded;
    const listed = async () =>
      (await chat.listForStore(seller.id, store.id, { filter: "reply" })).threads.length;
    expect(await count()).toBe(1);
    expect(await listed()).toBe(1);

    await chat.setStoreFlag(seller.id, store.id, r.threadId, "block", true);
    expect(await count()).toBe(0);
    expect(await listed()).toBe(0);
    await chat.setStoreFlag(seller.id, store.id, r.threadId, "block", false);

    await prisma.chatThread.update({
      where: { id: r.threadId },
      data: { lastConsumerMessageAt: new Date(Date.now() - 31 * 24 * 60 * 60 * 1000) },
    });
    expect(await count()).toBe(0);
    await prisma.chatThread.update({
      where: { id: r.threadId },
      data: { lastConsumerMessageAt: new Date() },
    });
    expect(await count()).toBe(1);

    await prisma.consumer.update({ where: { id: consumer.id }, data: { withdrawnAt: new Date() } });
    expect(await count()).toBe(0);
    // "전체"에는 남는다
    expect((await chat.listForStore(seller.id, store.id, { filter: "all" })).threads.length).toBe(
      1,
    );
  });

  it("관리자 브리핑 숫자: 처리할 신고, 스토어가 답하지 않은 방(24시간 넘은 것), 최근 글 수", async () => {
    const { chat, admin, prisma, consumer, store, seller } = await build();
    await chat.agreeRules("CONSUMER", consumer.id, CHAT_RULES_VERSION);
    const r = await chat.startForConsumer(consumer.id, {
      storeId: store.id,
      clientId: cid(),
      text: "문의",
    });
    let sum = await admin.summary();
    expect(sum.openReports).toBe(0);
    expect(sum.awaitingReplyByStore).toEqual([
      expect.objectContaining({ storeId: store.id, awaiting: 1, over24h: 0 }),
    ]);
    expect(sum.messagesLast24h).toBe(1);
    expect(sum.newThreadsLast24h).toBe(1);

    await prisma.chatThread.update({
      where: { id: r.threadId },
      data: { lastMessageAt: new Date(Date.now() - 25 * 60 * 60 * 1000) },
    });
    await chat.reportForStore(seller.id, store.id, r.threadId, { reason: "SPAM" });
    sum = await admin.summary();
    expect(sum.openReports).toBe(1);
    expect(sum.oldestOpenReportAt).not.toBeNull();
    expect(sum.awaitingReplyByStore[0]).toMatchObject({ awaiting: 1, over24h: 1 });

    // 스토어가 답하면 빠진다
    await chat.agreeRules("SELLER", seller.id, CHAT_RULES_VERSION);
    await chat.sendForStore(seller.id, store.id, r.threadId, { clientId: cid(), text: "답" });
    sum = await admin.summary();
    expect(sum.awaitingReplyByStore).toEqual([]);
  });

  it("보관 기간: 마지막 글 3년 지난 방은 지우고, 신고 처리 1년이 안 됐거나 처리 중이면 남긴다", async () => {
    const { chat, cleanup, prisma, consumer, store, deleteFilesByUrl } = await build();
    await chat.agreeRules("CONSUMER", consumer.id, CHAT_RULES_VERSION);
    const old = await chat.startForConsumer(consumer.id, {
      storeId: store.id,
      clientId: cid(),
      text: "오래된 문의",
    });
    const seller2 = await createTestSeller(prisma);
    const store2 = await createTestStore(prisma, seller2.id, { name: "두번째가게" });
    const reported = await chat.startForConsumer(consumer.id, {
      storeId: store2.id,
      clientId: cid(),
      text: "신고된 오래된 문의",
    });
    const seller3 = await createTestSeller(prisma);
    const store3 = await createTestStore(prisma, seller3.id, { name: "세번째가게" });
    const recent = await chat.startForConsumer(consumer.id, {
      storeId: store3.id,
      clientId: cid(),
      text: "최근 문의",
    });
    const now = new Date("2030-06-01T00:00:00.000Z");
    const fourYearsAgo = new Date("2026-05-01T00:00:00.000Z");
    await prisma.chatThread.updateMany({
      where: { id: { in: [old.threadId, reported.threadId] } },
      data: { lastMessageAt: fourYearsAgo },
    });
    await prisma.chatThread.update({
      where: { id: recent.threadId },
      data: { lastMessageAt: new Date("2029-01-01T00:00:00.000Z") },
    });
    await prisma.chatMessage.updateMany({
      where: { threadId: old.threadId },
      data: { imageUrls: ["https://cdn.example/chat/old.jpg"] },
    });
    const rep = await chat.reportForStore(seller2.id, store2.id, reported.threadId, {
      reason: "SPAM",
    });
    await prisma.chatReport.update({
      where: { id: rep.reportId },
      data: { status: "RESOLVED", resolvedAt: new Date("2029-12-01T00:00:00.000Z") },
    });

    expect(await cleanup.purgeExpired(now)).toBe(1);
    const left = await prisma.chatThread.findMany({ select: { id: true } });
    expect(left.map((t) => t.id).sort()).toEqual([reported.threadId, recent.threadId].sort());
    expect(await prisma.chatMessage.count({ where: { threadId: old.threadId } })).toBe(0);
    expect(deleteFilesByUrl).toHaveBeenCalledWith(["https://cdn.example/chat/old.jpg"]);

    // 신고 처리 1년이 지나면 그 방도 지운다
    expect(await cleanup.purgeExpired(new Date("2031-01-02T00:00:00.000Z"))).toBe(1);
    expect(await prisma.chatThread.count({ where: { id: reported.threadId } })).toBe(0);
  });

  it("손님이 탈퇴하면 글·사진을 지우고, 가게 쪽에는 '탈퇴한 손님'으로 남아 더 못 쓴다", async () => {
    const { chat, cleanup, prisma, consumer, store, seller, deleteFilesByUrl } = await build();
    await chat.agreeRules("CONSUMER", consumer.id, CHAT_RULES_VERSION);
    await chat.agreeRules("SELLER", seller.id, CHAT_RULES_VERSION);
    const url = photo();
    const r = await chat.startForConsumer(consumer.id, {
      storeId: store.id,
      clientId: cid(),
      text: "문의",
      imageUrls: [url],
    });
    // 사진 파일은 탈퇴를 저장한 뒤 지우므로(AuthWithdrawService) 여기서는 주소만 돌려준다
    const res = await cleanup.deleteAllForConsumer(consumer.id);
    expect(res).toEqual({ messages: 1, photoUrls: [url] });
    expect(deleteFilesByUrl).not.toHaveBeenCalled();
    await prisma.consumer.update({ where: { id: consumer.id }, data: { withdrawnAt: new Date() } });
    const list = await chat.listForStore(seller.id, store.id, {});
    expect(list.threads[0].title).toBe("탈퇴한 손님");
    await expect(
      chat.sendForStore(seller.id, store.id, r.threadId, { clientId: cid(), text: "답" }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it("탈퇴한 손님의 신고된 대화는 탈퇴 때 남겼다가 신고 처리 1년 뒤 하루 정리에서 글·사진을 지운다(P-83, 12-22 검토)", async () => {
    const { chat, cleanup, prisma, consumer, store, seller, deleteFilesByUrl } = await build();
    await chat.agreeRules("CONSUMER", consumer.id, CHAT_RULES_VERSION);
    await chat.agreeRules("SELLER", seller.id, CHAT_RULES_VERSION);
    const url = photo();
    const r = await chat.startForConsumer(consumer.id, {
      storeId: store.id,
      clientId: cid(),
      text: "신고된 문의",
      imageUrls: [url],
    });
    const rep = await chat.reportForStore(seller.id, store.id, r.threadId, { reason: "SPAM" });
    const resolvedAt = new Date("2027-01-10T00:00:00.000Z");
    await prisma.chatReport.update({
      where: { id: rep.reportId },
      data: { status: "RESOLVED", resolvedAt },
    });
    // 탈퇴: 신고 처리 1년이 안 돼 남긴다
    await cleanup.deleteAllForConsumer(consumer.id, {
      now: new Date("2027-02-01T00:00:00.000Z"),
    });
    await prisma.consumer.update({ where: { id: consumer.id }, data: { withdrawnAt: new Date() } });
    expect(await prisma.chatMessage.count({ where: { threadId: r.threadId } })).toBe(1);

    expect(await cleanup.purgeWithdrawnReported(new Date("2027-12-01T00:00:00.000Z"))).toBe(0);
    expect(await prisma.chatMessage.count({ where: { threadId: r.threadId } })).toBe(1);

    deleteFilesByUrl.mockClear();
    expect(await cleanup.purgeWithdrawnReported(new Date("2028-01-11T00:00:00.000Z"))).toBe(1);
    expect(await prisma.chatMessage.count({ where: { threadId: r.threadId } })).toBe(0);
    expect(deleteFilesByUrl).toHaveBeenCalledWith([url]);
    // 방은 남아 가게 목록에 "탈퇴한 손님"으로 보인다
    const thread = await prisma.chatThread.findUniqueOrThrow({ where: { id: r.threadId } });
    expect(thread.lastMessagePreview).toBe("손님이 탈퇴해 대화가 지워졌어요");
    // 다음 날 다시 돌아도 지울 것이 없다
    expect(await cleanup.purgeWithdrawnReported(new Date("2028-01-12T00:00:00.000Z"))).toBe(0);
  });

  it("사장님이 탈퇴해 스토어가 지워져도 손님 쪽 대화는 남고, 손님은 더 못 보낸다", async () => {
    const { chat, prisma, consumer, store } = await build();
    await chat.agreeRules("CONSUMER", consumer.id, CHAT_RULES_VERSION);
    const r = await chat.startForConsumer(consumer.id, {
      storeId: store.id,
      clientId: cid(),
      text: "문의",
    });
    await prisma.store.delete({ where: { id: store.id } });
    const list = await chat.listForConsumer(consumer.id, {});
    expect(list.threads[0]).toMatchObject({ title: "구름베이커리", storeId: null });
    const msgs = await chat.messagesForConsumer(consumer.id, r.threadId, {});
    expect(msgs.messages).toHaveLength(1);
    expect(msgs.thread.write).toEqual({ ok: false, message: "가게가 Picake 채팅을 쓰지 않아요." });
  });

  it("탈퇴한 사장님 가게(스토어 줄은 남음): 지난 대화는 보이고, 쓰기·새 문의는 막는다. 정지는 그대로 둔다(12-23 검토)", async () => {
    const { chat, prisma, consumer, store, seller } = await build();
    await chat.agreeRules("CONSUMER", consumer.id, CHAT_RULES_VERSION);
    const ask = () =>
      chat.startForConsumer(consumer.id, { storeId: store.id, clientId: cid(), text: "문의" });
    const { threadId } = await ask();

    await prisma.seller.update({ where: { id: seller.id }, data: { isActive: false } });
    expect((await chat.threadForConsumer(consumer.id, threadId)).write.ok).toBe(true);

    await prisma.seller.update({ where: { id: seller.id }, data: { withdrawnAt: new Date() } });
    expect((await chat.messagesForConsumer(consumer.id, threadId, {})).messages).toHaveLength(1);
    expect((await chat.threadForConsumer(consumer.id, threadId)).write).toEqual({
      ok: false,
      message: CHAT_ERROR_MESSAGES.SHOP_LEFT,
    });
    await expect(
      chat.sendForConsumer(consumer.id, threadId, { clientId: cid(), text: "계세요?" }),
    ).rejects.toThrow(CHAT_ERROR_MESSAGES.SHOP_LEFT);
    await expect(ask()).rejects.toThrow(CHAT_ERROR_MESSAGES.SHOP_LEFT);
  });

  it("남의 방·남의 스토어 방은 볼 수 없다", async () => {
    const { chat, prisma, consumer, store, seller } = await build();
    await chat.agreeRules("CONSUMER", consumer.id, CHAT_RULES_VERSION);
    const r = await chat.startForConsumer(consumer.id, {
      storeId: store.id,
      clientId: cid(),
      text: "문의",
    });
    const stranger = await createTestConsumer(prisma);
    await expect(chat.messagesForConsumer(stranger.id, r.threadId, {})).rejects.toThrow();
    const otherSeller = await createTestSeller(prisma);
    await expect(
      chat.messagesForStore(otherSeller.id, store.id, r.threadId, {}),
    ).rejects.toBeInstanceOf(ForbiddenException);
    const otherStore = await createTestStore(prisma, seller.id, {
      name: "2호점",
      businessNo: `000-01-${Date.now() % 100000}`,
    });
    await expect(chat.messagesForStore(seller.id, otherStore.id, r.threadId, {})).rejects.toThrow();
  });

  it("새 글 확인(after)은 그 다음 것만, 위로 더 보기(before)는 앞 것", async () => {
    const { chat, consumer, store, seller } = await build();
    await chat.agreeRules("CONSUMER", consumer.id, CHAT_RULES_VERSION);
    await chat.agreeRules("SELLER", seller.id, CHAT_RULES_VERSION);
    const r = await chat.startForConsumer(consumer.id, {
      storeId: store.id,
      clientId: cid(),
      text: "1",
    });
    const two = await chat.sendForStore(seller.id, store.id, r.threadId, {
      clientId: cid(),
      text: "2",
    });
    await chat.sendForConsumer(consumer.id, r.threadId, { clientId: cid(), text: "3" });
    const after = await chat.messagesForConsumer(consumer.id, r.threadId, {
      after: two.messages[0].id,
    });
    expect(after.messages.map((m) => m.text)).toEqual(["3"]);
    const before = await chat.messagesForConsumer(consumer.id, r.threadId, {
      before: two.messages[0].id,
    });
    expect(before.messages.map((m) => m.text)).toEqual(["1"]);
    const shopList = await chat.listForStore(seller.id, store.id, { filter: "reply" });
    expect(shopList.threads).toHaveLength(1);
    expect(shopList.threads[0].needsReply).toBe(true);
  });
});
