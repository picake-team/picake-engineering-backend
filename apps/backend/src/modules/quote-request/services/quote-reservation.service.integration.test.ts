import { describe, expect, it, vi } from "vitest";
import { BadRequestException, ConflictException } from "@nestjs/common";
import type { ConfigService } from "@nestjs/config";

import { OrderStatus, QuoteCakeSize } from "@apps/backend/infra/database/prisma/generated/client";
import { ChatService } from "@apps/backend/modules/chat/services/chat.service";
import type { ChatNotifyService } from "@apps/backend/modules/chat/services/chat-notify.service";
import type { OpsAlertService } from "@apps/backend/modules/ops-alert/ops-alert.service";
import { CHAT_RULES_VERSION } from "@apps/backend/modules/chat/constants/chat.constants";
import { OrderCreateService } from "@apps/backend/modules/order/services/order-create.service";
import type { OrderLifecycleHookService } from "@apps/backend/modules/order/services/order-lifecycle-hook.service";
import type { OrderAutomationService } from "@apps/backend/modules/order/services/order-automation.service";
import { OrderSellerActionService } from "@apps/backend/modules/order/services/order-seller-action.service";
import { ORDER_ERROR_MESSAGES } from "@apps/backend/modules/order/constants/order.constants";
import { OrderMapperUtil } from "@apps/backend/modules/order/utils/order-mapper.util";
import { ReviewWritableListService } from "@apps/backend/modules/review/services/review-writable-list.service";
import { QuoteService } from "@apps/backend/modules/quote-request/services/quote.service";
import { QuoteReservationService } from "@apps/backend/modules/quote-request/services/quote-reservation.service";
import type { QuoteNotifyService } from "@apps/backend/modules/quote-request/services/quote-notify.service";
import {
  QUOTE_ERROR_MESSAGES,
  QUOTE_RESERVATION_ACTIVE_STATUSES,
} from "@apps/backend/modules/quote-request/constants/quote.constants";
import { QuoteRequestCleanupService } from "@apps/backend/modules/quote-request/services/quote-request-cleanup.service";
import { getTestPrisma } from "@apps/backend/test/integration/db";
import {
  createTestConsumer,
  createTestSeller,
  createTestStore,
} from "@apps/backend/test/integration/factories";
import { encryptBankAccountNumber } from "@apps/backend/common/utils/bank-account-encryption.util";

const H = 60 * 60 * 1000;

/**
 * 견적으로 예약하기(기획 I-01, 운영자 결정 2026-11-13): 입점 가게 견적을 고른 손님이 예약신청을 만들고,
 * 이후는 상품 예약과 같은 주문 흐름. 고른 뒤 예약 전까지 사장님은 견적을 고칠 수 있다.
 */
describe("견적으로 예약하기 (integration)", () => {
  let seq = 0;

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
    const hooks = { afterOrderStatusTransition: vi.fn() };
    const orderCreate = new OrderCreateService(
      prisma,
      hooks as unknown as OrderLifecycleHookService,
    );
    const reservation = new QuoteReservationService(prisma, orderCreate, chat);
    const seller = await createTestSeller(prisma);
    const store = await createTestStore(prisma, seller.id, { name: "구름베이커리" });
    const consumer = await createTestConsumer(prisma, { nickname: "케이크손님" });
    await chat.agreeRules("CONSUMER", consumer.id, CHAT_RULES_VERSION);
    await chat.agreeRules("SELLER", seller.id, CHAT_RULES_VERSION);

    const deadlineAt = new Date(Date.now() + 48 * H);
    const pickupAt = new Date(Date.now() + 72 * H);
    const req = await prisma.quoteRequest.create({
      data: {
        consumerId: consumer.id,
        pickupDate: "2026-12-24",
        pickupStartAt: pickupAt,
        deadlineAt,
        areaName: "연남동",
        distanceKm: 3,
        description: "하늘색 바탕에 곰돌이",
        size: QuoteCakeSize.NO1,
        quantity: 2,
        budgetMin: 30_000,
        budgetMax: 50_000,
        stores: { create: [{ storeId: store.id, name: store.name, sortOrder: 0 }] },
      },
      select: { id: true },
    });
    await quotes.sendNewRequestToApps(req.id);
    const input = (unitPrice: number) => ({
      unitPrice,
      similarity: "SIMILAR" as const,
      memo: "곰돌이는 입체로",
    });
    return {
      prisma,
      chat,
      quotes,
      orderCreate,
      reservation,
      hooks,
      notify,
      seller,
      store,
      consumer,
      requestId: req.id,
      pickupAt,
      input,
    };
  }

  it("상품에서 온 요청: 주문 이름은 상품 이름·크기, 직접 적은 크기는 주문 안에서만 보이고 픽업 24시간 뒤 가린다(2027-01-02)", async () => {
    const t = await build();
    await t.prisma.quoteRequest.update({
      where: { id: t.requestId },
      data: {
        quantity: 1,
        productId: "gone",
        productName: "달력 레터링 케이크",
        productPrice: 25_000,
        size: null,
        sizeText: "3호, 15명쯤 먹어요",
      },
    });
    await t.quotes.sellerSubmit(t.seller.id, t.store.id, t.requestId, t.input(90_000));
    const picked = (await t.quotes.consumerSection(t.consumer.id, t.requestId)).quotes[0];
    await t.quotes.choose(t.consumer.id, t.requestId, picked.id);
    const { orderId } = await t.reservation.reserve(t.consumer.id, t.requestId, {
      pickupDate: t.pickupAt.toISOString(),
    });
    const order = await t.prisma.order.findUniqueOrThrow({
      where: { id: orderId },
      include: OrderMapperUtil.ORDER_ITEMS_INCLUDE,
    });
    expect(order.productName).toBe("견적 달력 레터링 케이크 · 다른 크기");
    expect(OrderMapperUtil.quoteInfo(order)).toMatchObject({ sizeText: "3호, 15명쯤 먹어요" });
    const later = new Date(t.pickupAt.getTime() + 25 * H);
    expect(OrderMapperUtil.quoteInfo(order, later)).toMatchObject({
      sizeText: null,
      contentHidden: true,
    });
  });

  it("견적으로 만든 예약은 확인할 때 금액을 더할 수 없고, 더하지 않으면 견적 금액 그대로 확인된다(P-88)", async () => {
    const t = await build();
    await t.quotes.sellerSubmit(t.seller.id, t.store.id, t.requestId, t.input(25_000));
    const picked = (await t.quotes.consumerSection(t.consumer.id, t.requestId)).quotes[0];
    await t.quotes.choose(t.consumer.id, t.requestId, picked.id);
    const { orderId } = await t.reservation.reserve(t.consumer.id, t.requestId, {
      pickupDate: t.pickupAt.toISOString(),
    });
    const action = new OrderSellerActionService(
      t.prisma,
      { syncOrderLifecycleById: vi.fn() } as unknown as OrderAutomationService,
      t.hooks as unknown as OrderLifecycleHookService,
    );
    const confirm = (extra: object = {}) =>
      action.updateOrderStatusForSeller(
        orderId,
        { orderStatus: OrderStatus.PAYMENT_PENDING as never, ...extra },
        t.seller.id,
      );
    await expect(confirm({ extraPrice: 8000, extraPriceReason: "꽃 추가" })).rejects.toThrow(
      ORDER_ERROR_MESSAGES.EXTRA_PRICE_NOT_FOR_QUOTE,
    );
    await confirm();
    expect(await t.prisma.order.findUniqueOrThrow({ where: { id: orderId } })).toMatchObject({
      orderStatus: OrderStatus.PAYMENT_PENDING,
      totalPrice: 50_000,
      extraPrice: 0,
      extraPriceReason: null,
    });
  });

  it("입점 가게 견적을 고르면 예약 전까지 고칠 수 있고, 예약하면 예약신청 주문이 생기고 다시 고르기·고치기가 막힌다", async () => {
    const t = await build();
    await t.quotes.sellerSubmit(t.seller.id, t.store.id, t.requestId, t.input(25_000));
    const picked = (await t.quotes.consumerSection(t.consumer.id, t.requestId)).quotes[0];
    await t.quotes.choose(t.consumer.id, t.requestId, picked.id);

    // 고른 뒤 예약 전: 사장님이 금액을 고칠 수 있다(손님에게 고침 알림)
    expect((await t.quotes.sellerView(t.seller.id, t.store.id, t.requestId)).canEdit).toBe(true);
    await t.prisma.quote.updateMany({
      where: { quoteRequestId: t.requestId },
      data: { createdAt: new Date(Date.now() - 11 * 60 * 1000) },
    });
    const edited = await t.quotes.sellerSubmit(
      t.seller.id,
      t.store.id,
      t.requestId,
      t.input(26_000),
    );
    expect(edited.total).toBe(52_000);
    expect(t.notify.quoteArrived).toHaveBeenLastCalledWith(
      expect.objectContaining({ edited: true }),
    );

    const before = await t.quotes.consumerSection(t.consumer.id, t.requestId);
    expect(before).toMatchObject({ canReserve: true, reservationOrderId: null });

    // 예약 창을 연 사이 사장님이 고쳤으면(손님이 본 금액과 다르면) 다시 확인하게
    await expect(
      t.reservation.reserve(t.consumer.id, t.requestId, {
        pickupDate: t.pickupAt.toISOString(),
        expectedTotal: 50_000,
      }),
    ).rejects.toThrow(QUOTE_ERROR_MESSAGES.RESERVE_PRICE_CHANGED);

    // 손님이 물어본 글을 사장님이 아직 안 읽었으면 예약 카드가 안 읽음을 지우지 않는다
    const room = await t.prisma.chatThread.findFirstOrThrow({
      where: { consumerId: t.consumer.id },
      select: { id: true },
    });
    await t.chat.sendForConsumer(t.consumer.id, room.id, {
      clientId: `q-${Date.now()}`,
      text: "픽업 2시 괜찮을까요?",
    });

    const { orderId } = await t.reservation.reserve(t.consumer.id, t.requestId, {
      pickupDate: t.pickupAt.toISOString(),
      expectedTotal: 52_000,
    });
    const order = await t.prisma.order.findUniqueOrThrow({
      where: { id: orderId },
      include: OrderMapperUtil.ORDER_ITEMS_INCLUDE,
    });
    expect(order).toMatchObject({
      orderStatus: OrderStatus.RESERVATION_REQUESTED,
      productId: null,
      storeId: t.store.id,
      totalQuantity: 2,
      totalPrice: 52_000,
      reservationPhone: t.consumer.phone,
    });
    expect(order.productName).toBe("견적 1호 케이크");
    expect(t.hooks.afterOrderStatusTransition).toHaveBeenCalledWith(
      expect.objectContaining({ orderId, toStatus: OrderStatus.RESERVATION_REQUESTED }),
    );
    // 주문 응답: 견적 정보가 붙고 후기는 받지 않는다
    const dto = OrderMapperUtil.mapToOrderResponse(order);
    expect(dto.quote).toMatchObject({
      quoteRequestId: t.requestId,
      similarityLabel: "비슷하게",
      memo: "곰돌이는 입체로",
      description: "하늘색 바탕에 곰돌이",
      contentHidden: false,
    });
    await t.prisma.order.update({
      where: { id: orderId },
      data: { orderStatus: OrderStatus.PICKUP_COMPLETED },
    });
    const done = await t.prisma.order.findUniqueOrThrow({
      where: { id: orderId },
      include: OrderMapperUtil.ORDER_ITEMS_INCLUDE,
    });
    expect(OrderMapperUtil.mapToOrderResponse(done).myReviewUiStatus).toBe("NOT_AVAILABLE");
    const writable = await new ReviewWritableListService(t.prisma).getWritableOrdersForUser(
      t.consumer.id,
      { page: 1, limit: 20 } as never,
    );
    expect(JSON.stringify(writable)).not.toContain(orderId);
    await t.prisma.order.update({
      where: { id: orderId },
      data: { orderStatus: OrderStatus.RESERVATION_REQUESTED },
    });

    // 채팅방에 예약 카드, 사장님 "답할 채팅"은 만들지 않음
    const thread = await t.prisma.chatThread.findFirstOrThrow({
      where: { consumerId: t.consumer.id },
      select: {
        id: true,
        lastMessageSender: true,
        messages: { select: { kind: true, refOrderId: true } },
      },
    });
    // 안 읽은 손님 글이 있어서 "답할 채팅"으로 남는다
    expect(thread.lastMessageSender).toBe("CONSUMER");
    expect(thread.messages).toContainEqual({ kind: "ORDER", refOrderId: orderId });

    // 같은 견적으로 다시 예약 → 409, 사장님 견적 고치기 막힘, 화면에는 예약 번호
    await expect(
      t.reservation.reserve(t.consumer.id, t.requestId, { pickupDate: t.pickupAt.toISOString() }),
    ).rejects.toBeInstanceOf(ConflictException);
    const seller = await t.quotes.sellerView(t.seller.id, t.store.id, t.requestId);
    expect(seller).toMatchObject({ canEdit: false, orderId });
    await expect(
      t.quotes.sellerSubmit(t.seller.id, t.store.id, t.requestId, t.input(27_000)),
    ).rejects.toBeInstanceOf(BadRequestException);
    const after = await t.quotes.consumerSection(t.consumer.id, t.requestId);
    expect(after).toMatchObject({
      canReserve: false,
      reservationOrderId: orderId,
      rechooseUntil: null,
    });

    // 예약을 취소하면 다시 예약할 수 있다
    await t.prisma.order.update({
      where: { id: orderId },
      data: { orderStatus: OrderStatus.CANCEL_COMPLETED },
    });
    expect((await t.quotes.consumerSection(t.consumer.id, t.requestId)).canReserve).toBe(true);
  });

  it("고르지 않은 요청·입점 전 가게 견적은 예약할 수 없다", async () => {
    const t = await build();
    await expect(
      t.reservation.reserve(t.consumer.id, t.requestId, { pickupDate: t.pickupAt.toISOString() }),
    ).rejects.toThrow(QUOTE_ERROR_MESSAGES.RESERVE_NOT_CHOSEN);

    const section = await t.quotes.adminAddTarget(t.requestId, {
      kakaoPlaceId: `kp-${Date.now()}-${++seq}`,
      name: "솜사탕케이크",
    });
    const entered = await t.prisma.quoteRequestStore.findFirstOrThrow({
      where: { quoteRequestId: t.requestId, storeId: t.store.id },
      select: { id: true },
    });
    const unentered = section.targets.find((x) => x.targetId !== entered.id)!;
    const token = (await t.quotes.adminCreateLink(t.requestId, unentered.targetId)).linkUrl.split(
      "/q/",
    )[1];
    await t.quotes.linkSubmit(token, t.input(30_000));
    const q = (await t.quotes.consumerSection(t.consumer.id, t.requestId)).quotes[0];
    await t.quotes.choose(t.consumer.id, t.requestId, q.id);
    expect((await t.quotes.consumerSection(t.consumer.id, t.requestId)).canReserve).toBe(false);
    await expect(
      t.reservation.reserve(t.consumer.id, t.requestId, { pickupDate: t.pickupAt.toISOString() }),
    ).rejects.toThrow(QUOTE_ERROR_MESSAGES.RESERVE_UNENTERED);
  });

  it("예약과 다시 고르기가 겹치면 하나만 된다 — 고르지 않은 가게에 예약이 남지 않는다(12-23 검토)", async () => {
    const t = await build();
    const otherSeller = await createTestSeller(t.prisma);
    const otherStore = await createTestStore(t.prisma, otherSeller.id, { name: "달빛케이크" });
    await t.prisma.quoteRequestStore.create({
      data: {
        quoteRequestId: t.requestId,
        storeId: otherStore.id,
        name: otherStore.name,
        sortOrder: 1,
      },
    });
    await t.quotes.sellerSubmit(t.seller.id, t.store.id, t.requestId, t.input(25_000));
    await t.quotes.sellerSubmit(otherSeller.id, otherStore.id, t.requestId, t.input(27_000));
    const { quotes } = await t.quotes.consumerSection(t.consumer.id, t.requestId);
    const [mine, other] = [t.store.name, otherStore.name].map(
      (name) => quotes.find((q) => q.storeName === name)!,
    );
    await t.quotes.choose(t.consumer.id, t.requestId, mine.id);
    const fromQuote = (quoteId: string, storeId: string, unitPrice: number) =>
      t.orderCreate.createOrderFromQuote({
        consumerId: t.consumer.id,
        storeId,
        quoteId,
        productName: "견적 1호 케이크",
        productImages: [],
        totalQuantity: 2,
        totalPrice: unitPrice * 2,
        expectedUnitPrice: unitPrice,
        pickupAt: t.pickupAt,
        reservationContactName: null,
        reservationPhone: null,
        activeStatuses: QUOTE_RESERVATION_ACTIVE_STATUSES,
      });

    // ① 예약이 고른 견적을 읽은 뒤 다른 견적으로 바뀌었다 → 옛 견적으로는 예약되지 않는다
    await t.quotes.choose(t.consumer.id, t.requestId, other.id);
    await expect(fromQuote(mine.id, t.store.id, 25_000)).rejects.toThrow("고른 견적이 바뀌었어요");
    await t.quotes.choose(t.consumer.id, t.requestId, mine.id);

    // 예약 창에서 본 견적(다른 기기에서 다시 고르기 전)으로는 예약되지 않는다 — 금액이 같아도
    await expect(
      t.reservation.reserve(t.consumer.id, t.requestId, {
        pickupDate: t.pickupAt.toISOString(),
        quoteId: other.id,
      }),
    ).rejects.toThrow("고른 견적이 바뀌었어요");

    // ② 다시 고르기가 요청을 읽은 뒤 예약이 들어왔다 → 바꾸지 않는다(예약이 같은 줄을 잡고 있는 동안 기다렸다가)
    let choosing: Promise<unknown> = Promise.resolve();
    await t.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM quote_requests WHERE id = ${t.requestId} FOR UPDATE`;
      choosing = t.quotes.choose(t.consumer.id, t.requestId, other.id).catch((e) => e);
      await new Promise((resolve) => setTimeout(resolve, 300));
      await tx.order.create({
        data: {
          orderNumber: `T-${t.requestId}`,
          consumerId: t.consumer.id,
          storeId: t.store.id,
          quoteId: mine.id,
          storeName: t.store.name,
          totalQuantity: 2,
          totalPrice: 50_000,
          orderStatus: OrderStatus.RESERVATION_REQUESTED,
        },
      });
    });
    await expect(choosing).resolves.toMatchObject({
      message: QUOTE_ERROR_MESSAGES.RESERVED_CANNOT_RECHOOSE,
    });

    // ③ 동시에 눌러도 살아 있는 예약의 가게 = 고른 가게
    await t.prisma.order.deleteMany({ where: { quoteId: mine.id } });
    const results = await Promise.allSettled([
      t.reservation.reserve(t.consumer.id, t.requestId, { pickupDate: t.pickupAt.toISOString() }),
      t.quotes.choose(t.consumer.id, t.requestId, other.id),
    ]);
    expect(results.some((r) => r.status === "fulfilled")).toBe(true);
    const request = await t.prisma.quoteRequest.findUniqueOrThrow({ where: { id: t.requestId } });
    const orders = await t.prisma.order.findMany({
      where: { quote: { quoteRequestId: t.requestId } },
      select: { quote: { select: { targetId: true } } },
    });
    for (const o of orders) expect(o.quote?.targetId).toBe(request.chosenTargetId);
  });

  it("11-18 검토: 계좌는 입금대기 때만, 손님 참고 사진은 픽업 24시간 뒤 주문 그림·가게 쪽 예약 카드에서 빠지고, 잠근 뒤 금액이 다르면 예약하지 않는다", async () => {
    const t = await build();
    const photo = "https://cdn.picakes.test/uploads/quote/ref.jpg";
    await t.prisma.quoteRequest.update({
      where: { id: t.requestId },
      data: { photoUrls: [photo] },
    });
    await t.prisma.store.update({
      where: { id: t.store.id },
      data: {
        bankName: "KB_KOOKMIN",
        bankAccountNumber: encryptBankAccountNumber("1234567890"),
        accountHolderName: "김사장",
      },
    });
    // 사장님 견적 사진 없이 보냄 → 주문 그림은 손님 참고 사진
    await t.quotes.sellerSubmit(t.seller.id, t.store.id, t.requestId, t.input(25_000));
    const picked = (await t.quotes.consumerSection(t.consumer.id, t.requestId)).quotes[0];
    await t.quotes.choose(t.consumer.id, t.requestId, picked.id);

    // 손님이 본 금액(잠그기 전에 읽은 값)과 잠근 뒤 금액이 다르면 만들지 않는다
    await expect(
      t.orderCreate.createOrderFromQuote({
        consumerId: t.consumer.id,
        storeId: t.store.id,
        quoteId: picked.id,
        productName: "견적 1호 케이크",
        productImages: [],
        totalQuantity: 2,
        totalPrice: 48_000,
        expectedUnitPrice: 24_000,
        pickupAt: t.pickupAt,
        reservationContactName: null,
        reservationPhone: null,
        activeStatuses: ["RESERVATION_REQUESTED"],
      }),
    ).rejects.toThrow("사장님이 견적을 고쳤어요");

    const { orderId } = await t.reservation.reserve(t.consumer.id, t.requestId, {
      pickupDate: t.pickupAt.toISOString(),
      expectedTotal: 50_000,
    });
    const load = () =>
      t.prisma.order.findUniqueOrThrow({
        where: { id: orderId },
        include: OrderMapperUtil.ORDER_ITEMS_INCLUDE,
      });

    // 예약할 때의 환불·취소 규정을 남긴다 — 예약 뒤 가게가 바꿔도 그대로(2026-11-18)
    const policyAtReserve = (await load()).refundCancellationPolicy;
    expect(policyAtReserve).not.toBeNull();
    await t.prisma.store.update({
      where: { id: t.store.id },
      data: {
        refundCancellationPolicy: {
          rules: [{ daysBeforePickup: 0, refundDescription: "바뀐 규정" }],
        },
      },
    });
    expect(OrderMapperUtil.mapToOrderResponse(await load()).storeRefundCancellationPolicy).toEqual(
      policyAtReserve,
    );

    // 예약신청(사장님 확인 전): 계좌 없음
    const requested = OrderMapperUtil.mapToOrderResponse(await load());
    expect(requested.productImages).toEqual([photo]);
    expect(requested).toMatchObject({
      storeBankName: null,
      storeBankAccountNumber: null,
      storeAccountHolderName: null,
    });
    // 입금대기: 계좌를 준다
    await t.prisma.order.update({
      where: { id: orderId },
      data: { orderStatus: OrderStatus.PAYMENT_PENDING },
    });
    expect(OrderMapperUtil.mapToOrderResponse(await load())).toMatchObject({
      storeBankName: "KB_KOOKMIN",
      storeBankAccountNumber: "1234567890",
      storeAccountHolderName: "김사장",
    });

    // 가게 쪽 채팅 예약 카드에는 그림을 보내지 않는다(손님 쪽은 그대로)
    const room = await t.prisma.chatThread.findFirstOrThrow({
      where: { consumerId: t.consumer.id },
      select: { id: true },
    });
    const shopSide = await t.chat.messagesForStore(t.seller.id, t.store.id, room.id, {});
    const consumerSide = await t.chat.messagesForConsumer(t.consumer.id, room.id, {});
    const card = (r: typeof shopSide) => r.messages.find((m) => m.card?.type === "ORDER")?.card;
    expect(card(shopSide)?.imageUrl).toBeNull();
    expect(card(consumerSide)?.imageUrl).toBe(photo);

    // 픽업 24시간 뒤: 요청서 사진처럼 주문 그림에서도 빠진다
    await t.prisma.order.update({
      where: { id: orderId },
      data: {
        orderStatus: OrderStatus.PICKUP_COMPLETED,
        pickupDate: new Date(Date.now() - 25 * H),
      },
    });
    const after = OrderMapperUtil.mapToOrderResponse(await load());
    expect(after.quote?.contentHidden).toBe(true);
    expect(after.productImages).toEqual([]);
    expect(after.storeBankAccountNumber).toBeNull();

    // 손님이 탈퇴하면 견적 요청이 지워져 주문의 견적 연결도 끊긴다 — 가려 둔 손님 사진이 사장님에게 다시 보이면 안 된다(12-23 검토)
    const cleaned = await new QuoteRequestCleanupService(t.prisma).deleteAllForConsumer(
      t.consumer.id,
    );
    expect(cleaned.photoUrls).toContain(photo);
    const kept = await load();
    expect(kept.quoteId).toBeNull();
    expect(OrderMapperUtil.mapToOrderResponse(kept).productImages).toEqual([]);
  });
});
