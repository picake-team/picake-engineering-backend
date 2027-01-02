import { describe, expect, it, vi } from "vitest";
import { BadRequestException, ConflictException, ForbiddenException } from "@nestjs/common";
import type { ConfigService } from "@nestjs/config";

import {
  Prisma,
  QuoteCakeSize,
  QuoteRequestStatus,
} from "@apps/backend/infra/database/prisma/generated/client";
import { ChatService } from "@apps/backend/modules/chat/services/chat.service";
import type { ChatNotifyService } from "@apps/backend/modules/chat/services/chat-notify.service";
import type { OpsAlertService } from "@apps/backend/modules/ops-alert/ops-alert.service";
import {
  CHAT_ERROR_MESSAGES,
  CHAT_RULES_VERSION,
} from "@apps/backend/modules/chat/constants/chat.constants";
import { QuoteService } from "@apps/backend/modules/quote-request/services/quote.service";
import { QuoteRequestReadService } from "@apps/backend/modules/quote-request/services/quote-request-read.service";
import { QuoteJobsService } from "@apps/backend/modules/quote-request/services/quote-jobs.service";
import type { QuoteNotifyService } from "@apps/backend/modules/quote-request/services/quote-notify.service";
import { QUOTE_ERROR_MESSAGES } from "@apps/backend/modules/quote-request/constants/quote.constants";
import { getTestPrisma } from "@apps/backend/test/integration/db";
import { testUploadUrl } from "@apps/backend/test/integration/upload-url";
import {
  createTestConsumer,
  createTestProduct,
  createTestSeller,
  createTestStore,
} from "@apps/backend/test/integration/factories";

const H = 60 * 60 * 1000;

/**
 * 견적 ②(기획 I-46, 운영자 결정 2026-11-12)를 실제 Postgres로 확인한다:
 * 지정한 입점 가게의 판매자 앱 채팅으로 요청서 카드, 사장님 견적, 운영자 가게 추가·견적 링크,
 * 링크 안 대화, 고르기와 다른 가게 쓰기 잠금, 다시 고르기, 마감 배치.
 */
describe("견적 ② (integration)", () => {
  let seq = 0;
  const cid = () => `client-${Date.now()}-${++seq}`;

  async function build() {
    const prisma = getTestPrisma();
    const chatNotify = {
      afterMessage: vi.fn().mockResolvedValue(undefined),
      afterRead: vi.fn().mockResolvedValue(undefined),
      afterQuoteEvent: vi.fn().mockResolvedValue(undefined),
    };
    const chat = new ChatService(
      prisma,
      chatNotify as unknown as ChatNotifyService,
      { notifyChatReport: vi.fn() } as unknown as OpsAlertService,
    );
    const notify = {
      quoteArrived: vi.fn().mockResolvedValue(undefined),
      ops: vi.fn().mockResolvedValue(undefined),
      reminder: vi.fn().mockResolvedValue(undefined),
      closedWithoutQuote: vi.fn().mockResolvedValue(undefined),
    };
    const config = { get: () => "https://picakes.test" } as unknown as ConfigService;
    const quotes = new QuoteService(prisma, config, chat, notify as unknown as QuoteNotifyService);
    const jobs = new QuoteJobsService(prisma, notify as unknown as QuoteNotifyService, quotes);
    const seller = await createTestSeller(prisma);
    const store = await createTestStore(prisma, seller.id, { name: "구름베이커리" });
    const consumer = await createTestConsumer(prisma, { nickname: "케이크손님" });
    await chat.agreeRules("CONSUMER", consumer.id, CHAT_RULES_VERSION);
    await chat.agreeRules("SELLER", seller.id, CHAT_RULES_VERSION);

    async function createRequest(
      opts: {
        deadlineInHours?: number;
        data?: Partial<Prisma.QuoteRequestUncheckedCreateInput>;
      } = {},
    ) {
      const deadlineAt = new Date(Date.now() + (opts.deadlineInHours ?? 48) * H);
      const req = await prisma.quoteRequest.create({
        data: {
          consumerId: consumer.id,
          pickupDate: "2026-12-24",
          pickupStartAt: new Date(deadlineAt.getTime() + H),
          deadlineAt,
          areaName: "연남동",
          areaSido: "서울",
          areaFullName: "서울 마포구 연남동",
          distanceKm: 3,
          description: "하늘색 바탕에 곰돌이",
          size: QuoteCakeSize.NO1,
          quantity: 1,
          budgetMin: 30_000,
          budgetMax: 50_000,
          ...opts.data,
          stores: { create: [{ storeId: store.id, name: store.name, sortOrder: 0 }] },
        },
        select: { id: true },
      });
      return req.id;
    }

    return {
      prisma,
      chat,
      chatNotify,
      quotes,
      jobs,
      notify,
      seller,
      store,
      consumer,
      createRequest,
    };
  }

  const quoteInput = (unitPrice: number) => ({
    unitPrice,
    similarity: "EXACT" as const,
    contacts: [{ type: "INSTAGRAM" as const, value: "@gureum_bakery" }],
    memo: "곰돌이는 입체로 올려요",
  });

  it("지정한 입점 가게: 판매자 앱 채팅에 요청서 카드가 가고, 손님 목록에는 가게가 답하기 전까지 숨는다", async () => {
    const t = await build();
    const requestId = await t.createRequest();
    await t.quotes.sendNewRequestToApps(requestId);
    await t.quotes.sendNewRequestToApps(requestId); // 두 번 불러도 카드는 하나

    const sellerList = await t.chat.listForStore(t.seller.id, t.store.id, {});
    expect(sellerList.threads).toHaveLength(1);
    expect(sellerList.threads[0]).toMatchObject({ quoteRequest: true, needsReply: true });
    expect(t.chatNotify.afterQuoteEvent).toHaveBeenCalledTimes(1);
    const room = await t.chat.messagesForStore(
      t.seller.id,
      t.store.id,
      sellerList.threads[0].id,
      {},
    );
    expect(room.messages.map((m) => m.kind)).toEqual(["QUOTE_REQUEST"]);
    expect(room.messages[0].card).toMatchObject({
      type: "QUOTE_REQUEST",
      refId: requestId,
      quoteState: "OPEN",
    });
    expect(room.thread.write.ok).toBe(true);

    expect((await t.chat.listForConsumer(t.consumer.id, {})).threads).toHaveLength(0);

    // 사장님이 앱에서 견적을 보내면 방이 손님 목록에 보이고, 견적 카드는 안 읽음을 만들지 않는다
    const view = await t.quotes.sellerView(t.seller.id, t.store.id, requestId);
    expect(view.state).toBe("OPEN");
    const q = await t.quotes.sellerSubmit(t.seller.id, t.store.id, requestId, quoteInput(58000));
    expect(q).toMatchObject({ total: 58000, similarityLabel: "거의 똑같이", isPicakeStore: true });
    // 손님이 연락할 곳은 가게 쪽에는 바로 보인다
    expect(q.contacts).toEqual([
      {
        type: "INSTAGRAM",
        label: "인스타그램",
        value: "gureum_bakery",
        href: "https://www.instagram.com/gureum_bakery",
      },
    ]);
    expect(t.notify.quoteArrived).toHaveBeenCalledWith(
      expect.objectContaining({ requestId, edited: false, total: 58000 }),
    );
    const consumerList = await t.chat.listForConsumer(t.consumer.id, {});
    expect(consumerList.threads).toHaveLength(1);
    expect(consumerList.threads[0].unread).toBe(false);
    // 미리보기는 보는 쪽 말투로
    expect(consumerList.threads[0].lastMessagePreview).toBe("견적이 도착했어요");
    const afterQuote = await t.chat.listForStore(t.seller.id, t.store.id, {});
    expect(afterQuote.threads[0]).toMatchObject({ needsReply: false, quoteRequest: false });

    // 손님 화면: 처음 열면 새 견적, 다시 열면 본 견적
    const first = await t.quotes.consumerSection(t.consumer.id, requestId);
    expect(first.quotes[0]).toMatchObject({
      unseen: true,
      canChoose: true,
      storeName: "구름베이커리",
    });
    expect(first.quotes[0].threadId).toBe(consumerList.threads[0].id);
    // 손님에게 연락할 곳은 이 가게를 고르기 전에는 보이지 않는다
    expect(first.quotes[0].contacts).toEqual([]);
    expect((await t.quotes.consumerSection(t.consumer.id, requestId)).quotes[0].unseen).toBe(false);

    // 고치면 "고침"과 고침 알림. 10분 안에 또 고치면 알림은 다시 보내지 않는다
    await t.prisma.quote.updateMany({
      where: { quoteRequestId: requestId },
      data: { createdAt: new Date(Date.now() - 11 * 60 * 1000) },
    });
    const edited = await t.quotes.sellerSubmit(
      t.seller.id,
      t.store.id,
      requestId,
      quoteInput(55000),
    );
    expect(edited.edited).toBe(true);
    expect(t.notify.quoteArrived).toHaveBeenLastCalledWith(
      expect.objectContaining({ edited: true }),
    );
    const calls = t.notify.quoteArrived.mock.calls.length;
    await t.quotes.sellerSubmit(t.seller.id, t.store.id, requestId, quoteInput(54000));
    expect(t.notify.quoteArrived.mock.calls.length).toBe(calls);

    // 연락할 곳 칸이 없는 화면이 고치면(contacts 없음) 적어 둔 연락할 곳은 그대로
    const kept = await t.quotes.sellerSubmit(t.seller.id, t.store.id, requestId, {
      unitPrice: 53000,
      similarity: "EXACT",
    });
    expect(kept.contacts.map((c) => c.value)).toEqual(["gureum_bakery"]);
  });

  describe("상품 화면에서 연 요청(2027-01-02)", () => {
    async function withProduct() {
      const t = await build();
      const product = await createTestProduct(t.prisma, t.store.id, {
        name: "달력 레터링 케이크",
        salePrice: 25_000,
        images: ["https://cdn.test/a.jpg", "https://cdn.test/b.jpg"],
      });
      const request = (data: Partial<Prisma.QuoteRequestUncheckedCreateInput>) =>
        t.createRequest({
          data: {
            productId: product.id,
            productName: product.name,
            productPrice: product.salePrice,
            size: null,
            budgetMin: null,
            budgetMax: null,
            entry: "PRODUCT",
            ...data,
          },
        });
      const view = (id: string) => t.quotes.sellerView(t.seller.id, t.store.id, id);
      return { ...t, product, request, view };
    }

    it("요청서 맨 위에 상품, 크기는 시작 값과 다를 때만 값을 붙이고, 채팅 카드에는 안 정한 예산을 쓰지 않는다", async () => {
      const t = await withProduct();
      const sized = await t.request({
        productSizeId: "s_no1",
        productSizeLabel: "1호",
        productSizePrice: 40_000,
        budgetMax: 50_000,
      });
      expect(await t.view(sized)).toMatchObject({
        cake: "달력 레터링 케이크 · 1호",
        product: {
          id: t.product.id,
          name: "달력 레터링 케이크",
          price: 25_000,
          imageUrl: "https://cdn.test/a.jpg",
        },
        size: { label: "1호", price: 40_000, text: null },
        budget: "5만원까지",
      });
      const cheapest = await t.request({
        productSizeId: "s_lunch",
        productSizeLabel: "도시락",
        productSizePrice: 25_000,
      });
      expect(await t.view(cheapest)).toMatchObject({
        size: { label: "도시락", price: null, text: null },
        budget: "안 정했어요",
      });

      await t.quotes.sendNewRequestToApps(sized);
      await t.quotes.sendNewRequestToApps(cheapest);
      const room = (await t.chat.listForStore(t.seller.id, t.store.id, {})).threads[0].id;
      const cards = (await t.chat.messagesForStore(t.seller.id, t.store.id, room, {})).messages.map(
        (m) => m.card?.subtitle,
      );
      expect(cards).toEqual([
        expect.stringMatching(/ · 1호 · 예산 5만원까지$/),
        expect.stringMatching(/ · 도시락$/),
      ]);
    });

    it("직접 적은 크기는 설명·요청 사항처럼 끝난 요청에서 가리고, 채팅 카드에는 넣지 않는다", async () => {
      const t = await withProduct();
      const id = await t.request({ sizeText: "3호, 15명쯤 먹어요" });
      expect((await t.view(id)).size).toEqual({
        label: "다른 크기",
        price: null,
        text: "3호, 15명쯤 먹어요",
      });
      await t.quotes.sendNewRequestToApps(id);
      const room = (await t.chat.listForStore(t.seller.id, t.store.id, {})).threads[0].id;
      const card = (await t.chat.messagesForStore(t.seller.id, t.store.id, room, {})).messages[0]
        .card;
      expect(card?.subtitle).toMatch(/ · 다른 크기$/);

      await t.prisma.quoteRequest.update({
        where: { id },
        data: { status: QuoteRequestStatus.CLOSED, closeReason: "CONSUMER", closedAt: new Date() },
      });
      const ended = await t.view(id);
      expect(ended).toMatchObject({
        contentHidden: true,
        description: null,
        size: { label: "다른 크기", price: null, text: null },
      });
      // 상품은 사장님 것이라 끝난 뒤에도 그대로 보인다
      expect(ended.product?.name).toBe("달력 레터링 케이크");
    });

    it("사장님이 상품을 고치면 이름·값은 보낼 때 그대로·사진은 지금 것, 지우면 이름·값만 남는다", async () => {
      const t = await withProduct();
      const id = await t.request({ size: QuoteCakeSize.NO2 });
      await t.prisma.product.update({
        where: { id: t.product.id },
        data: { name: "새 이름", salePrice: 20_000, images: ["https://cdn.test/new.jpg"] },
      });
      expect((await t.view(id)).product).toEqual({
        id: t.product.id,
        name: "달력 레터링 케이크",
        price: 25_000,
        imageUrl: "https://cdn.test/new.jpg",
      });
      await t.prisma.product.delete({ where: { id: t.product.id } });
      expect(await t.view(id)).toMatchObject({
        cake: "달력 레터링 케이크 · 2호",
        product: { id: null, name: "달력 레터링 케이크", price: 25_000, imageUrl: null },
        size: { label: "2호", price: null, text: null },
      });
    });

    it("이름을 남기기 전 요청은 지금 상품에서 읽고, 상품 없이 연 요청에는 상품 줄이 없다", async () => {
      const t = await withProduct();
      const old = await t.request({
        productName: null,
        productPrice: null,
        size: QuoteCakeSize.NO1,
      });
      expect(await t.view(old)).toMatchObject({
        cake: "1호 케이크",
        product: { id: t.product.id, name: "달력 레터링 케이크", price: 25_000 },
        size: { label: "1호", price: null, text: null },
      });
      const plain = await t.createRequest();
      expect(await t.view(plain)).toMatchObject({
        cake: "1호 케이크",
        product: null,
        size: { label: "1호", price: null, text: null },
        budget: "3만~5만원",
      });
    });
  });

  it("정지된 사장님 가게의 견적은 고를 수 없고, 고른 가게가 정지되면 예약하기가 꺼진다(P-91 — 전에는 예약 창을 다 채운 뒤에야 막힘, 12-23)", async () => {
    const t = await build();
    const requestId = await t.createRequest();
    await t.quotes.sellerSubmit(t.seller.id, t.store.id, requestId, quoteInput(58000));
    const quoteId = (await t.quotes.consumerSection(t.consumer.id, requestId)).quotes[0].id;
    const setActive = (isActive: boolean) =>
      t.prisma.seller.update({ where: { id: t.seller.id }, data: { isActive } });

    await setActive(false);
    const suspended = await t.quotes.consumerSection(t.consumer.id, requestId);
    expect(suspended.quotes[0].canChoose).toBe(false);
    expect(suspended.quotes[0].storeNotOrderable).toBe(true);
    await expect(t.quotes.choose(t.consumer.id, requestId, quoteId)).rejects.toThrow(
      "지금은 이 가게에 예약할 수 없어요.",
    );
    expect(
      (await t.prisma.quoteRequest.findUniqueOrThrow({ where: { id: requestId } })).chosenTargetId,
    ).toBeNull();

    await setActive(true);
    await t.quotes.choose(t.consumer.id, requestId, quoteId);
    const chosen = await t.quotes.consumerSection(t.consumer.id, requestId);
    expect(chosen.canReserve).toBe(true);
    expect(chosen.quotes[0].storeNotOrderable).toBe(false);

    await setActive(false);
    expect((await t.quotes.consumerSection(t.consumer.id, requestId)).canReserve).toBe(false);
  });

  it("고른 가게 24시간 무응답 운영 알림: 디스코드가 끝내 받지 못하면 다음 차례에 다시 보낸다(전에는 표시만 남고 사라짐, 12-23)", async () => {
    const t = await build();
    const requestId = await t.createRequest();
    await t.quotes.sellerSubmit(t.seller.id, t.store.id, requestId, quoteInput(58000));
    const quoteId = (await t.quotes.consumerSection(t.consumer.id, requestId)).quotes[0].id;
    await t.quotes.choose(t.consumer.id, requestId, quoteId);
    const dayAgo = new Date(Date.now() - 25 * H);
    await t.prisma.quoteRequest.update({ where: { id: requestId }, data: { chosenAt: dayAgo } });
    await t.prisma.chatThread.updateMany({
      where: { consumerId: t.consumer.id },
      data: { lastMessageSender: "CONSUMER", lastConsumerMessageAt: dayAgo },
    });
    const stallAlertedAt = async () =>
      (await t.prisma.quoteRequest.findUniqueOrThrow({ where: { id: requestId } })).stallAlertedAt;

    t.notify.ops.mockResolvedValueOnce(false);
    expect(await t.jobs.chosenNoReply(new Date())).toBe(0);
    expect(await stallAlertedAt()).toBeNull();

    t.notify.ops.mockResolvedValueOnce(true);
    expect(await t.jobs.chosenNoReply(new Date())).toBe(1);
    expect(await stallAlertedAt()).not.toBeNull();
    expect(t.notify.ops).toHaveBeenLastCalledWith("CHOSEN_NO_REPLY", requestId, "구름베이커리");
  });

  it("운영 알림이 계속 실패하면 알릴 때부터 6시간까지만 다시 보낸다(웹후크가 지워지면 5분마다 끝없이 되풀이하던 것, 12-23 검토)", async () => {
    const t = await build();
    const requestId = await t.createRequest();
    await t.quotes.sellerSubmit(t.seller.id, t.store.id, requestId, quoteInput(58000));
    const quoteId = (await t.quotes.consumerSection(t.consumer.id, requestId)).quotes[0].id;
    await t.quotes.choose(t.consumer.id, requestId, quoteId);
    // 24시간 무응답이 된 지 7시간
    const longAgo = new Date(Date.now() - 31 * H);
    await t.prisma.quoteRequest.update({ where: { id: requestId }, data: { chosenAt: longAgo } });
    await t.prisma.chatThread.updateMany({
      where: { consumerId: t.consumer.id },
      data: { lastMessageSender: "CONSUMER", lastConsumerMessageAt: longAgo },
    });
    // 견적이 온 것을 알린 호출은 빼고 센다
    t.notify.ops.mockReset().mockResolvedValue(false);
    expect(await t.jobs.chosenNoReply(new Date())).toBe(0);
    expect(await t.jobs.chosenNoReply(new Date())).toBe(0);
    expect(t.notify.ops).toHaveBeenCalledTimes(1);
  });

  it("고르기: 화면을 띄워 둔 사이 가게가 금액을 고쳤으면 옛 금액으로는 골라지지 않는다(12-23 검토)", async () => {
    const t = await build();
    const requestId = await t.createRequest();
    await t.quotes.sellerSubmit(t.seller.id, t.store.id, requestId, quoteInput(50000));
    const before = (await t.quotes.consumerSection(t.consumer.id, requestId)).quotes[0];
    await t.quotes.sellerSubmit(t.seller.id, t.store.id, requestId, quoteInput(70000));

    await expect(
      t.quotes.choose(t.consumer.id, requestId, before.id, before.total),
    ).rejects.toThrow("가게가 견적을 고쳤어요. 바뀐 금액을 확인하고 다시 골라 주세요.");
    const row = await t.prisma.quoteRequest.findUniqueOrThrow({ where: { id: requestId } });
    expect(row.chosenTargetId).toBeNull();

    const after = (await t.quotes.consumerSection(t.consumer.id, requestId)).quotes[0];
    expect(after.total).toBe(70000);
    await t.quotes.choose(t.consumer.id, requestId, after.id, after.total);
    expect(
      (await t.prisma.quoteRequest.findUniqueOrThrow({ where: { id: requestId } })).chosenTargetId,
    ).not.toBeNull();
  });

  it("손님 이름·휴대폰: 보낼 때 안내를 본 요청만 가게 쪽에 보이고, 다른 가게를 고르면 사라진다(11-13)", async () => {
    const t = await build();
    const old = await t.createRequest();
    await t.quotes.sendNewRequestToApps(old);
    // 바뀌기 전에 보낸 요청(안내를 못 봄)은 보이지 않는다
    expect((await t.quotes.sellerView(t.seller.id, t.store.id, old)).customer).toBeNull();

    const requestId = await t.createRequest();
    await t.prisma.quoteRequest.update({ where: { id: requestId }, data: { shareContact: true } });
    await t.quotes.sendNewRequestToApps(requestId);
    const seen = await t.quotes.sellerView(t.seller.id, t.store.id, requestId);
    expect(seen.customer?.name).toBe(t.consumer.name);
    expect(seen.customer?.phone).toMatch(/^010-\d{4}-\d{4}$/);
    await t.quotes.sellerSubmit(t.seller.id, t.store.id, requestId, quoteInput(58000));

    const section = await t.quotes.adminAddTarget(requestId, {
      kakaoPlaceId: `kp-${Date.now()}-${++seq}`,
      name: "솜사탕케이크",
    });
    const unentered = section.targets.find((x) => !x.quote && x.state === "OPEN")!;
    const token = (await t.quotes.adminCreateLink(requestId, unentered.targetId)).linkUrl.split(
      "/q/",
    )[1];
    expect((await t.quotes.linkView(token)).customer?.phone).toBe(seen.customer?.phone);

    // 입점 가게를 고르면 고르지 않은 가게(링크)에서는 사라지고, 고른 가게에는 남는다
    const picked = (await t.quotes.consumerSection(t.consumer.id, requestId)).quotes[0];
    await t.quotes.choose(t.consumer.id, requestId, picked.id);
    expect((await t.quotes.linkView(token)).customer).toBeNull();
    expect((await t.quotes.sellerView(t.seller.id, t.store.id, requestId)).customer).not.toBeNull();
  });

  it("운영자 가게 추가·견적 링크 → 링크로 견적, 링크 안 대화, 고르면 다른 가게 쓰기 잠금·다시 고르기", async () => {
    const t = await build();
    const requestId = await t.createRequest();
    await t.quotes.sendNewRequestToApps(requestId);
    await t.quotes.sellerSubmit(t.seller.id, t.store.id, requestId, quoteInput(58000));

    const section = await t.quotes.adminAddTarget(requestId, {
      kakaoPlaceId: `kp-${Date.now()}-${++seq}`,
      name: "솜사탕케이크",
    });
    const unentered = section.targets.find((x) => !x.quote && x.state === "OPEN")!;
    await expect(
      t.quotes.adminAddTarget(requestId, { storeId: t.store.id }),
    ).rejects.toBeInstanceOf(ConflictException);

    const { linkUrl } = await t.quotes.adminCreateLink(requestId, unentered.targetId);
    expect(linkUrl).toMatch(/^https:\/\/picakes\.test\/q\/[A-Za-z0-9_-]{32}$/);
    const token = linkUrl.split("/q/")[1];
    expect((await t.quotes.adminCreateLink(requestId, unentered.targetId)).linkUrl).toBe(linkUrl);

    const opened = await t.quotes.linkView(token);
    expect(opened).toMatchObject({
      state: "OPEN",
      showEntryGuide: true,
      chatOpen: false,
      area: "서울 마포구 연남동",
    });
    // 잘못된 연락할 곳(남의 주소)은 받지 않는다
    await expect(
      t.quotes.linkSubmit(token, {
        ...quoteInput(52000),
        contacts: [{ type: "KAKAO" as const, value: "https://example.com/kakao" }],
      }),
    ).rejects.toThrow(QUOTE_ERROR_MESSAGES.CONTACT_INVALID);
    await t.quotes.linkSubmit(token, {
      ...quoteInput(52000),
      contacts: [
        { type: "KAKAO" as const, value: "pf.kakao.com/_somsatang" },
        { type: "PHONE" as const, value: "02-123-4567" },
      ],
    });
    const sent = await t.quotes.linkView(token);
    expect(sent).toMatchObject({ state: "SENT", chatOpen: true });
    // 가게가 고칠 때 미리 채움
    expect(sent.prefillContacts.map((c) => c.type)).toEqual(["KAKAO", "PHONE"]);
    expect(t.notify.ops).toHaveBeenCalledWith("QUOTE_ARRIVED", requestId, "솜사탕케이크");

    // 손님이 입점 전 가게에 묻고, 가게는 링크에서 답한다
    const consumerSec = await t.quotes.consumerSection(t.consumer.id, requestId);
    expect(consumerSec.quotes).toHaveLength(2);
    expect(consumerSec.askedCount).toBe(2);
    const unenteredQuote = consumerSec.quotes.find((q) => !q.isPicakeStore)!;
    await t.chat.sendForConsumer(t.consumer.id, unenteredQuote.threadId!, {
      clientId: cid(),
      text: "곰돌이 두 개도 되나요?",
    });
    const linkRoom = await t.quotes.linkMessages(token, {});
    expect(linkRoom?.messages.map((m) => m.kind)).toEqual(["QUOTE", "TEXT"]);
    expect(linkRoom?.thread?.unenteredShop).toBe(true);
    await t.quotes.linkSend(token, { clientId: cid(), text: "네 가능해요" });

    // 입점 가게를 고르면 입점 전 가게 쪽은 잠기고, 손님이 다시 말을 걸면 풀린다
    const picake = consumerSec.quotes.find((q) => q.isPicakeStore)!;
    const chosen = await t.quotes.choose(t.consumer.id, requestId, picake.id);
    expect(chosen.threadId).toBe(picake.threadId);
    const sellerRoom = await t.chat.messagesForStore(t.seller.id, t.store.id, picake.threadId!, {});
    expect(sellerRoom.messages.at(-1)).toMatchObject({ kind: "QUOTE_CHOSEN" });
    expect(t.chatNotify.afterQuoteEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        seller: expect.objectContaining({ title: "손님이 견적을 골랐어요" }),
      }),
    );
    await expect(t.quotes.linkSend(token, { clientId: cid(), text: "혹시..." })).rejects.toThrow(
      CHAT_ERROR_MESSAGES.OTHER_CHOSEN,
    );
    const lockedView = await t.quotes.linkMessages(token, {});
    expect(lockedView?.messages.at(-1)?.card).toMatchObject({
      type: "QUOTE_CHOSEN",
      otherChosen: true,
    });
    // 손님 쪽에는 "다른 가게를 골랐어요" 카드가 보이지 않는다
    const consumerView = await t.chat.messagesForConsumer(
      t.consumer.id,
      unenteredQuote.threadId!,
      {},
    );
    expect(consumerView.messages.some((m) => m.card?.otherChosen)).toBe(false);
    await expect(t.quotes.linkSubmit(token, quoteInput(50000))).rejects.toThrow(
      QUOTE_ERROR_MESSAGES.ALREADY_CHOSEN,
    );

    // 24시간 안에는 다른 견적으로 다시 고를 수 있다 → 입점 전 가게는 운영자 알림
    expect(unenteredQuote.contacts).toEqual([]);
    const again = await t.quotes.choose(t.consumer.id, requestId, unenteredQuote.id);
    expect(again.threadId).toBe(unenteredQuote.threadId);
    // 고른 뒤에는 그 가게가 적은 연락할 곳이 손님에게 보인다(다른 가게 것은 계속 안 보임)
    const afterChoose = await t.quotes.consumerSection(t.consumer.id, requestId);
    expect(afterChoose.quotes.find((q) => q.id === unenteredQuote.id)?.contacts).toEqual([
      {
        type: "KAKAO",
        label: "카카오톡 채널",
        value: "https://pf.kakao.com/_somsatang",
        href: "https://pf.kakao.com/_somsatang",
      },
      { type: "PHONE", label: "전화", value: "02-123-4567", href: "tel:021234567" },
    ]);
    expect(afterChoose.quotes.find((q) => q.isPicakeStore)?.contacts).toEqual([]);
    expect(t.notify.ops).toHaveBeenCalledWith("CHOSEN_UNENTERED", requestId, "솜사탕케이크");
    await t.quotes.linkSend(token, { clientId: cid(), text: "감사합니다! 연락드릴게요" });
    const admin = await t.quotes.adminSection(requestId);
    expect(admin).toMatchObject({ chosenIsUnentered: true, chosenNotifiedAt: null });
    await t.quotes.adminMarkChosenNotified(requestId);
    expect((await t.quotes.adminSection(requestId)).chosenNotifiedAt).not.toBeNull();

    // 주간 회의 숫자: 관리자 목록에 견적이 들어온 길별 수와 고름
    const adminList = await new QuoteRequestReadService(t.prisma).listForAdmin({
      page: 1,
      limit: 50,
    });
    const row = adminList.data.find((x) => x.id === requestId)!;
    expect(row).toMatchObject({
      quoteCount: 2,
      chosen: true,
      // 손님이 넣은 가게만 센다(운영자가 더한 입점 전 가게는 빼고)
      storeCount: 1,
      quoteSources: { LINK: 1, SELLER: 1, ADMIN: 0 },
    });

    // 고른 가게(같은 견적)를 다시 고를 수는 없다
    await expect(
      t.quotes.choose(t.consumer.id, requestId, unenteredQuote.id),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it("같은 손님이 같은 입점 전 가게에 다시 요청하면 새 링크에는 이번 요청이 온 뒤 대화만 보인다", async () => {
    const t = await build();
    const kakaoPlaceId = `kp-again-${Date.now()}-${++seq}`;
    const first = await t.createRequest();
    await t.quotes.adminAddTarget(first, { kakaoPlaceId, name: "솜사탕케이크" });
    const target1 = await t.prisma.quoteRequestStore.findFirstOrThrow({
      where: { quoteRequestId: first, kakaoPlaceId },
    });
    const token1 = (await t.quotes.adminCreateLink(first, target1.id)).linkUrl.split("/q/")[1];
    await t.quotes.linkSubmit(token1, quoteInput(52000));
    const q1 = (await t.quotes.consumerSection(t.consumer.id, first)).quotes.find(
      (q) => !q.isPicakeStore,
    )!;
    await t.chat.sendForConsumer(t.consumer.id, q1.threadId!, {
      clientId: cid(),
      text: "지난 요청",
    });
    expect((await t.quotes.linkMessages(token1, {}))?.messages).toHaveLength(2);

    await new Promise((r) => setTimeout(r, 5));
    const second = await t.createRequest();
    await t.quotes.adminAddTarget(second, { kakaoPlaceId, name: "솜사탕케이크" });
    const target2 = await t.prisma.quoteRequestStore.findFirstOrThrow({
      where: { quoteRequestId: second, kakaoPlaceId },
    });
    const token2 = (await t.quotes.adminCreateLink(second, target2.id)).linkUrl.split("/q/")[1];
    // 같은 방이지만 새 링크에는 지난 요청 대화가 보이지 않는다
    expect((await t.quotes.linkMessages(token2, {}))?.messages ?? []).toHaveLength(0);
    await t.quotes.linkSubmit(token2, quoteInput(48000));
    const room = await t.quotes.linkMessages(token2, {});
    expect(room?.messages.map((m) => m.kind)).toEqual(["QUOTE"]);
    // 손님 채팅방에는 지난 대화까지 그대로
    const consumerRoom = await t.chat.messagesForConsumer(t.consumer.id, q1.threadId!, {});
    expect(consumerRoom.messages.some((m) => m.text === "지난 요청")).toBe(true);
  });

  it("입점 전 가게 링크 대화: 기한이 지나면 읽지도 못한다. 고른 가게는 픽업 다음 날까지 열려 있다(12-23 검토)", async () => {
    const t = await build();
    const requestId = await t.createRequest();
    const kakaoPlaceId = `kp-${Date.now()}-${++seq}`;
    await t.quotes.adminAddTarget(requestId, { kakaoPlaceId, name: "솜사탕케이크" });
    const target = await t.prisma.quoteRequestStore.findFirstOrThrow({
      where: { quoteRequestId: requestId, kakaoPlaceId },
    });
    const token = (await t.quotes.adminCreateLink(requestId, target.id)).linkUrl.split("/q/")[1];
    await t.quotes.linkSubmit(token, quoteInput(52000));
    const state = async (data: object) => {
      await t.prisma.quoteRequest.update({ where: { id: requestId }, data });
      const [view, room] = [await t.quotes.linkView(token), await t.quotes.linkMessages(token, {})];
      return { open: view.chatOpen, readable: room !== null };
    };
    const day = 24 * H;
    const ago = (days: number) => new Date(Date.now() - days * day);

    expect(await state({})).toEqual({ open: true, readable: true });
    // 고르지 않은 채 끝난 지 8일
    expect(await state({ status: QuoteRequestStatus.CLOSED, closedAt: ago(8) })).toEqual({
      open: false,
      readable: false,
    });
    // 고른 지 20일 됐지만 픽업이 사흘 뒤
    const chosen = {
      status: QuoteRequestStatus.CONNECTED,
      closedAt: null,
      chosenTargetId: target.id,
      chosenAt: ago(20),
    };
    expect(await state({ ...chosen, pickupStartAt: ago(-3) })).toEqual({
      open: true,
      readable: true,
    });
    expect(await state({ ...chosen, pickupStartAt: ago(3) })).toEqual({
      open: false,
      readable: false,
    });
  });

  it("끝난 요청은 가게에 손님 글·사진을 보내지 않는다(처리방침 보유 기간), 고른 가게는 보인다", async () => {
    const t = await build();
    const requestId = await t.createRequest();
    await t.prisma.quoteRequest.update({
      where: { id: requestId },
      data: {
        photoUrls: ["https://example.com/a.jpg", "https://example.com/b.jpg"],
        photoDetails: [
          { designId: "bento-heart-lettering", parts: ["DECORATION"] },
          { designId: null, parts: ["ALL"] },
        ],
        requestNote: "딸기 넣어 주세요",
      },
    });
    await t.quotes.sendNewRequestToApps(requestId);
    expect(await t.quotes.sellerView(t.seller.id, t.store.id, requestId)).toMatchObject({
      contentHidden: false,
      description: "하늘색 바탕에 곰돌이",
      photoUrls: ["https://example.com/a.jpg", "https://example.com/b.jpg"],
      // 가게에도 "1번 · 장식만"처럼 보이게 사진 정보를 같이 준다(기획 I-112)
      photoDetails: [
        { designId: "bento-heart-lettering", parts: ["DECORATION"] },
        { designId: null, parts: ["ALL"] },
      ],
    });
    // 고르면 고른 가게는 계속 본다
    await t.quotes.sellerSubmit(t.seller.id, t.store.id, requestId, quoteInput(40000));
    const q = (await t.quotes.consumerSection(t.consumer.id, requestId)).quotes[0];
    await t.quotes.choose(t.consumer.id, requestId, q.id);
    expect(await t.quotes.sellerView(t.seller.id, t.store.id, requestId)).toMatchObject({
      state: "CHOSEN_ME",
      contentHidden: false,
    });
    // 다른 요청이 닫히면 그 가게에는 손님 글·사진이 가지 않는다
    const closed = await t.createRequest();
    await t.quotes.sendNewRequestToApps(closed);
    await t.prisma.quoteRequest.update({
      where: { id: closed },
      data: { status: QuoteRequestStatus.CLOSED, closedAt: new Date() },
    });
    expect(await t.quotes.sellerView(t.seller.id, t.store.id, closed)).toMatchObject({
      state: "CLOSED",
      contentHidden: true,
      description: null,
      requestNote: null,
      photoUrls: [],
      photoDetails: [],
    });
    // 채팅 카드 사진도 가게 쪽에는 주지 않는다
    const room = await t.chat.messagesForStore(t.seller.id, t.store.id, q.threadId!, {});
    expect(room.messages.filter((m) => m.card).every((m) => m.card!.imageUrl === null)).toBe(true);
  });

  it("어려워요로 답한 가게는 그사이 견적이 다 모이면 견적으로 바꿀 수 없다", async () => {
    const t = await build();
    const requestId = await t.createRequest();
    await t.quotes.sendNewRequestToApps(requestId);
    await t.quotes.sellerDecline(t.seller.id, t.store.id, requestId, "FULLY_BOOKED");
    expect(await t.quotes.sellerView(t.seller.id, t.store.id, requestId)).toMatchObject({
      state: "DECLINED",
      canEdit: true,
    });
    for (let i = 0; i < 5; i += 1) {
      const kakaoPlaceId = `kp-full-${Date.now()}-${++seq}`;
      await t.quotes.adminAddTarget(requestId, { kakaoPlaceId, name: `가게${i}` });
      const target = await t.prisma.quoteRequestStore.findFirstOrThrow({
        where: { quoteRequestId: requestId, kakaoPlaceId },
      });
      await t.quotes.adminSubmit(requestId, target.id, quoteInput(40000 + i));
    }
    expect(await t.quotes.sellerView(t.seller.id, t.store.id, requestId)).toMatchObject({
      state: "DECLINED",
      canEdit: false,
    });
  });

  it("어려워요는 손님에게 한 줄로, 보낸 뒤에는 어려워요 대신 고치기", async () => {
    const t = await build();
    const requestId = await t.createRequest();
    await t.quotes.sendNewRequestToApps(requestId);
    await t.quotes.sellerDecline(t.seller.id, t.store.id, requestId, "FULLY_BOOKED");
    const sec = await t.quotes.consumerSection(t.consumer.id, requestId);
    // 이유는 손님에게 주지 않는다
    expect(sec.declined).toEqual([{ targetId: expect.any(String), storeName: "구름베이커리" }]);
    expect((await t.quotes.sellerView(t.seller.id, t.store.id, requestId)).state).toBe("DECLINED");
    await t.quotes.sellerSubmit(t.seller.id, t.store.id, requestId, quoteInput(40000));
    expect((await t.quotes.consumerSection(t.consumer.id, requestId)).declined).toHaveLength(0);
    await expect(
      t.quotes.sellerDecline(t.seller.id, t.store.id, requestId, "BUDGET"),
    ).rejects.toBeInstanceOf(BadRequestException);

    // 다른 사장님은 이 요청을 볼 수 없다
    const other = await createTestSeller(t.prisma);
    await expect(t.quotes.sellerView(other.id, t.store.id, requestId)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it("사장님이 차단한 손님의 새 요청은 카드·휴대폰 알림 없이 보낸 것으로만 적고, 홈 '견적 요청'에서 빠진다(P-81, 12-22 검토)", async () => {
    const t = await build();
    const first = await t.createRequest();
    await t.quotes.sendNewRequestToApps(first);
    const [thread] = (await t.chat.listForStore(t.seller.id, t.store.id, {})).threads;
    await t.chat.setStoreFlag(t.seller.id, t.store.id, thread.id, "block", true);
    t.chatNotify.afterQuoteEvent.mockClear();

    const second = await t.createRequest();
    await t.quotes.sendNewRequestToApps(second);

    expect(t.chatNotify.afterQuoteEvent).not.toHaveBeenCalled();
    const room = await t.chat.messagesForStore(t.seller.id, t.store.id, thread.id, {});
    expect(room.messages.map((m) => m.card?.refId)).toEqual([first]);
    // 다시 보내기 작업이 되풀이하지 않게(차단당한 것도 알리지 않게) 보낸 것으로 적는다
    const target = await t.prisma.quoteRequestStore.findFirstOrThrow({
      where: { quoteRequestId: second },
    });
    expect(target.sentToAppAt).not.toBeNull();
    expect(await t.chat.unreadForStore(t.seller.id, t.store.id)).toMatchObject({
      quoteRequests: 0,
    });
  });

  it("홈 '견적 요청' 숫자: 차단한 동안 온 요청은 차단을 풀어도 세지 않고(열 카드가 없음), 손님이 차단한 요청도 뺀다(12-23 검토)", async () => {
    const t = await build();
    const count = async () =>
      (await t.chat.unreadForStore(t.seller.id, t.store.id)).quoteRequests as number;
    const first = await t.createRequest();
    await t.quotes.sendNewRequestToApps(first);
    const [thread] = (await t.chat.listForStore(t.seller.id, t.store.id, {})).threads;
    await t.chat.setStoreFlag(t.seller.id, t.store.id, thread.id, "block", true);
    await t.quotes.sendNewRequestToApps(await t.createRequest());
    await t.chat.setStoreFlag(t.seller.id, t.store.id, thread.id, "block", false);
    expect(await count()).toBe(1); // 카드가 있는 첫 요청만

    await t.prisma.chatThread.update({
      where: { id: thread.id },
      data: { blockedByConsumerAt: new Date() },
    });
    expect(await count()).toBe(0);
  });

  it("손님이 가게를 차단하면 가게는 견적을 보낼 수 없다(채팅처럼 '지금은 메시지를 보낼 수 없어요.', 12-22 검토)", async () => {
    const t = await build();
    const requestId = await t.createRequest();
    await t.quotes.sendNewRequestToApps(requestId);
    const [thread] = (await t.chat.listForStore(t.seller.id, t.store.id, {})).threads;
    await t.prisma.chatThread.update({
      where: { id: thread.id },
      data: { blockedByConsumerAt: new Date() },
    });

    await expect(
      t.quotes.sellerSubmit(t.seller.id, t.store.id, requestId, quoteInput(58000)),
    ).rejects.toThrow("지금은 메시지를 보낼 수 없어요.");
    expect(t.notify.quoteArrived).not.toHaveBeenCalled();
    expect(await t.prisma.quote.count({ where: { quoteRequestId: requestId } })).toBe(0);
  });

  it("손님이 차단한 가게: 이름·휴대폰이 가게 화면에서 빠지고, 운영자도 그 가게를 다른 요청에 넣을 수 없다(12-22 둘째 검토)", async () => {
    const t = await build();
    const requestId = await t.createRequest();
    await t.prisma.quoteRequest.update({ where: { id: requestId }, data: { shareContact: true } });
    await t.quotes.sendNewRequestToApps(requestId);
    expect((await t.quotes.sellerView(t.seller.id, t.store.id, requestId)).customer).not.toBeNull();

    const [thread] = (await t.chat.listForStore(t.seller.id, t.store.id, {})).threads;
    await t.prisma.chatThread.update({
      where: { id: thread.id },
      data: { blockedByConsumerAt: new Date() },
    });
    expect((await t.quotes.sellerView(t.seller.id, t.store.id, requestId)).customer).toBeNull();

    // 다른 요청(주변 가게)에 운영자가 그 가게를 넣으려 하면 막는다
    const other = await t.createRequest();
    await t.prisma.quoteRequestStore.deleteMany({ where: { quoteRequestId: other } });
    await expect(t.quotes.adminAddTarget(other, { storeId: t.store.id })).rejects.toThrow(
      "손님이 이 가게를 차단해서 넣을 수 없어요.",
    );
  });

  it("손님이 차단한 입점 전 가게(같은 카카오 장소)는 운영자가 더하거나 새 견적 링크를 만들 수 없다(12-23 검토)", async () => {
    const t = await build();
    const place = { kakaoPlaceId: "8115619", name: "동네 케이크" };
    const first = await t.createRequest();
    await t.quotes.adminAddTarget(first, place);
    const target = await t.prisma.quoteRequestStore.findFirstOrThrow({
      where: { quoteRequestId: first, kakaoPlaceId: place.kakaoPlaceId },
    });
    const shop = await t.prisma.shop.create({
      data: { kakaoPlaceId: place.kakaoPlaceId, name: place.name, unentered: true },
    });
    await t.prisma.chatThread.create({
      data: { consumerId: t.consumer.id, shopId: shop.id, blockedByConsumerAt: new Date() },
    });

    await expect(t.quotes.adminCreateLink(first, target.id)).rejects.toThrow(
      "손님이 이 가게를 차단해서 넣을 수 없어요.",
    );
    await expect(t.quotes.adminAddTarget(await t.createRequest(), place)).rejects.toThrow(
      "손님이 이 가게를 차단해서 넣을 수 없어요.",
    );
  });

  it("손님이 차단한 가게 방에는 요청서 카드를 넣지 않는다(차단 직전 운영자가 넣은 경우 등)", async () => {
    const t = await build();
    const first = await t.createRequest();
    await t.quotes.sendNewRequestToApps(first);
    const [thread] = (await t.chat.listForStore(t.seller.id, t.store.id, {})).threads;
    await t.prisma.chatThread.update({
      where: { id: thread.id },
      data: { blockedByConsumerAt: new Date() },
    });
    t.chatNotify.afterQuoteEvent.mockClear();

    const second = await t.createRequest();
    await t.quotes.sendNewRequestToApps(second);

    expect(
      await t.prisma.chatMessage.count({
        where: { threadId: thread.id, kind: "QUOTE_REQUEST", refQuoteRequestId: second },
      }),
    ).toBe(0);
    expect(t.chatNotify.afterQuoteEvent).not.toHaveBeenCalled();
  });

  it("끝난 요청에는 운영자가 가게를 더하거나 새 견적 링크를 만들 수 없다(12-22 둘째 검토)", async () => {
    const t = await build();
    const requestId = await t.createRequest();
    await t.quotes.adminAddTarget(requestId, {
      kakaoPlaceId: `kp-${Date.now()}-${++seq}`,
      name: "솜사탕케이크",
    });
    const unentered = await t.prisma.quoteRequestStore.findFirstOrThrow({
      where: { quoteRequestId: requestId, storeId: null },
    });
    await t.prisma.quoteRequest.update({
      where: { id: requestId },
      data: { deadlineAt: new Date(Date.now() - H) },
    });

    await expect(
      t.quotes.adminAddTarget(requestId, {
        kakaoPlaceId: `kp-${Date.now()}-${++seq}`,
        name: "늦은케이크",
      }),
    ).rejects.toThrow(QUOTE_ERROR_MESSAGES.NOT_ACCEPTING);
    await expect(t.quotes.adminCreateLink(requestId, unentered.id)).rejects.toThrow(
      QUOTE_ERROR_MESSAGES.NOT_ACCEPTING,
    );
  });

  it("마감 배치: 견적이 없으면 마감 알림, 마감 3시간 전 알림톡은 한 번", async () => {
    const t = await build();
    const empty = await t.createRequest({ deadlineInHours: -1 });
    const withQuote = await t.createRequest({ deadlineInHours: -1 });
    await t.prisma.quoteRequest.update({
      where: { id: withQuote },
      data: { deadlineAt: new Date(Date.now() + H) },
    });
    await t.quotes.sendNewRequestToApps(withQuote);
    await t.quotes.sellerSubmit(t.seller.id, t.store.id, withQuote, quoteInput(30000));
    await t.prisma.quoteRequest.update({
      where: { id: withQuote },
      data: { arrivalAlimtalkAt: new Date(Date.now() - 10 * H) },
    });

    await t.jobs.runOnce();
    const closed = await t.prisma.quoteRequest.findUniqueOrThrow({ where: { id: empty } });
    expect(closed).toMatchObject({ status: QuoteRequestStatus.CLOSED, closeReason: "EXPIRED" });
    expect(t.notify.closedWithoutQuote).toHaveBeenCalledWith(empty);
    expect(t.notify.reminder).toHaveBeenCalledWith(withQuote);
  });

  it("요청이 끝나면 답하지 않은 요청서 카드 방은 사장님 답할 것에서 빠진다(마감·손님이 닫음)", async () => {
    const t = await build();
    const expired = await t.createRequest();
    await t.quotes.sendNewRequestToApps(expired);
    const before = await t.chat.unreadForStore(t.seller.id, t.store.id);
    // 홈은 "견적 요청" 줄로 세고 "답할 채팅"에서는 뺀다
    expect(before).toMatchObject({ replyNeeded: 1, replyNeededChats: 0, quoteRequests: 1 });
    await t.prisma.quoteRequest.update({
      where: { id: expired },
      data: { deadlineAt: new Date(Date.now() - 1000) },
    });
    await t.jobs.runOnce();
    const after = await t.chat.unreadForStore(t.seller.id, t.store.id);
    expect(after).toMatchObject({ replyNeeded: 0, unreadThreads: 0, quoteRequests: 0 });
    const list = await t.chat.listForStore(t.seller.id, t.store.id, {});
    const room = await t.chat.messagesForStore(t.seller.id, t.store.id, list.threads[0].id, {});
    expect(room.messages[0].card?.quoteState).toBe("CLOSED");
  });

  it("같은 손님의 요청 두 개 중 하나가 끝나도, 남은 요청은 사장님 답할 것에 그대로", async () => {
    const t = await build();
    const first = await t.createRequest();
    const second = await t.createRequest();
    await t.quotes.sendNewRequestToApps(second);
    await t.quotes.sendNewRequestToApps(first);
    expect(await t.chat.unreadForStore(t.seller.id, t.store.id)).toMatchObject({
      replyNeeded: 1,
      quoteRequests: 2,
    });
    // 나중 카드(first)가 끝나도 앞 카드(second)는 아직 답을 기다린다
    await t.prisma.quoteRequest.update({
      where: { id: first },
      data: { status: QuoteRequestStatus.CLOSED, closedAt: new Date() },
    });
    await t.quotes.retireRequestCards(first);
    expect(await t.chat.unreadForStore(t.seller.id, t.store.id)).toMatchObject({
      replyNeeded: 1,
      quoteRequests: 1,
    });
    // 남은 요청까지 끝나면 그때 답할 것에서 빠진다
    await t.prisma.quoteRequest.update({
      where: { id: second },
      data: { status: QuoteRequestStatus.CLOSED, closedAt: new Date() },
    });
    await t.quotes.retireRequestCards(second);
    expect(await t.chat.unreadForStore(t.seller.id, t.store.id)).toMatchObject({
      replyNeeded: 0,
      quoteRequests: 0,
    });
  });

  it("사장님 홈 견적 요청 수: 받은 요청은 세고 견적을 보내면 빠진다", async () => {
    const t = await build();
    const requestId = await t.createRequest();
    await t.quotes.sendNewRequestToApps(requestId);
    expect(await t.chat.unreadForStore(t.seller.id, t.store.id)).toMatchObject({
      quoteRequests: 1,
      replyNeededChats: 0,
    });
    await t.quotes.sellerSubmit(t.seller.id, t.store.id, requestId, quoteInput(58000));
    expect(await t.chat.unreadForStore(t.seller.id, t.store.id)).toMatchObject({
      quoteRequests: 0,
      replyNeeded: 0,
      replyNeededChats: 0,
    });
  });

  it("판매자 앱으로 보낼 대상을 못 읽어도(DB 끊김) 오류를 밖으로 던지지 않는다(기다리지 않고 부르므로)", async () => {
    const { quotes } = await build();
    const prisma = getTestPrisma();
    const spy = vi
      .spyOn(prisma.quoteRequestStore, "findMany")
      .mockRejectedValueOnce(new Error("connection reset"));
    await expect(quotes.sendNewRequestToApps("no-such-request")).resolves.toBeUndefined();
    spy.mockRestore();
  });

  it("11-18 검토: 운영자가 사진 칸 없이 대신 고치면 가게가 붙인 사진은 그대로", async () => {
    const t = await build();
    const requestId = await t.createRequest();
    await t.quotes.sendNewRequestToApps(requestId);
    const photo = testUploadUrl("quote/q1.jpg");
    await t.quotes.sellerSubmit(t.seller.id, t.store.id, requestId, {
      ...quoteInput(50000),
      photoUrls: [photo],
    });
    const target = await t.prisma.quoteRequestStore.findFirstOrThrow({
      where: { quoteRequestId: requestId },
      select: { id: true },
    });
    const edited = await t.quotes.adminSubmit(requestId, target.id, {
      unitPrice: 55000,
      similarity: "EXACT",
    });
    expect(edited.total).toBe(55000);
    expect(edited.photoUrls).toEqual([photo]);
    // 사진 칸이 있는 화면이 빈 목록을 보내면 지운다
    const cleared = await t.quotes.sellerSubmit(t.seller.id, t.store.id, requestId, {
      ...quoteInput(55000),
      photoUrls: [],
    });
    expect(cleared.photoUrls).toEqual([]);
  });

  it("11-18 검토: 처음 보내기가 빠진 입점 가게에는 5분 일이 요청서 카드를 다시 보낸다(한 번만, 막 만든 것·끝난 것은 빼고)", async () => {
    const t = await build();
    const requestId = await t.createRequest(); // 처음 보내기를 부르지 않음(배포로 끊긴 것처럼)
    // 막 만든 대상은 처음 보내기에 맡긴다
    expect(await t.quotes.resendUnsentToApps()).toBe(0);
    await t.prisma.quoteRequestStore.updateMany({
      where: { quoteRequestId: requestId },
      data: { createdAt: new Date(Date.now() - 3 * 60 * 1000) },
    });
    const closedId = await t.createRequest();
    await t.prisma.quoteRequestStore.updateMany({
      where: { quoteRequestId: closedId },
      data: { createdAt: new Date(Date.now() - 3 * 60 * 1000) },
    });
    await t.prisma.quoteRequest.update({
      where: { id: closedId },
      data: { status: QuoteRequestStatus.CLOSED },
    });

    await t.jobs.runOnce();
    const sent = await t.prisma.quoteRequestStore.findMany({
      where: { quoteRequestId: { in: [requestId, closedId] } },
      select: { quoteRequestId: true, sentToAppAt: true },
    });
    expect(sent.find((x) => x.quoteRequestId === requestId)?.sentToAppAt).not.toBeNull();
    expect(sent.find((x) => x.quoteRequestId === closedId)?.sentToAppAt).toBeNull();
    expect(await t.quotes.resendUnsentToApps()).toBe(0);
    const cards = await t.prisma.chatMessage.count({
      where: { refQuoteRequestId: requestId, kind: "QUOTE_REQUEST" },
    });
    expect(cards).toBe(1);
  });

  it("어느 쪽이든 차단한 가게의 견적은 고를 수 없다 — 골라도 서로 말할 수 없음(P-81, 12-23 검토)", async () => {
    for (const blockedBy of ["blockedByShopAt", "blockedByConsumerAt"] as const) {
      const t = await build();
      const requestId = await t.createRequest();
      const quote = await t.quotes.sellerSubmit(
        t.seller.id,
        t.store.id,
        requestId,
        quoteInput(38_000),
      );
      const section = await t.quotes.consumerSection(t.consumer.id, requestId);
      expect(section.quotes[0].canChoose).toBe(true);

      await t.prisma.chatThread.updateMany({
        where: { consumerId: t.consumer.id },
        data: { [blockedBy]: new Date() },
      });
      const blocked = await t.quotes.consumerSection(t.consumer.id, requestId);
      expect(blocked.quotes[0].canChoose).toBe(false);
      await expect(t.quotes.choose(t.consumer.id, requestId, quote.id)).rejects.toThrow(
        QUOTE_ERROR_MESSAGES.CANNOT_CHOOSE,
      );
    }
  });

  it("응답을 놓치고 같은 견적을 다시 보내면 '고침'도 채팅 카드도 생기지 않는다. 하나라도 바꾸면 고친 견적(12-23 검토)", async () => {
    const t = await build();
    const requestId = await t.createRequest();
    const send = (unitPrice: number) =>
      t.quotes.sellerSubmit(t.seller.id, t.store.id, requestId, quoteInput(unitPrice));
    const cards = () =>
      t.prisma.chatMessage.count({
        where: { kind: "QUOTE", thread: { consumerId: t.consumer.id } },
      });

    const first = await send(38_000);
    const again = await send(38_000);
    expect(again).toMatchObject({ id: first.id, unitPrice: 38_000, edited: false });
    expect(await cards()).toBe(1);
    expect(t.notify.quoteArrived).toHaveBeenCalledTimes(1);

    expect(await send(39_000)).toMatchObject({ id: first.id, unitPrice: 39_000, edited: true });
    expect(await cards()).toBe(2);
  });
});
