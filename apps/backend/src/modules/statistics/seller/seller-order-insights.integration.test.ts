import { BadRequestException, ForbiddenException } from "@nestjs/common";
import { describe, expect, it } from "vitest";

import type { Prisma } from "@apps/backend/infra/database/prisma/generated/client";
import type { JwtVerifiedPayload } from "@apps/backend/modules/auth/types/auth.types";
import { SellerOrderInsightsService } from "@apps/backend/modules/statistics/seller/services/seller-order-insights.service";
import { SellerOrderStatisticsService } from "@apps/backend/modules/statistics/seller/services/seller-order-statistics.service";
import { getTestPrisma } from "@apps/backend/test/integration/db";
import {
  createTestConsumer,
  createTestOrder,
  createTestProduct,
  createTestSeller,
  createTestStore,
} from "@apps/backend/test/integration/factories";

const kst = (date: string, time = "12:00") => new Date(`${date}T${time}:00+09:00`);

/** 주문 통계에 더한 묶음(기획 I-119). 답을 아는 주문을 넣고 숫자를 맞춰 본다 */
describe("SellerOrderInsightsService (integration)", () => {
  const WEEK = { startDate: "2027-01-11", endDate: "2027-01-17" };

  async function setup() {
    const prisma = getTestPrisma();
    const seller = await createTestSeller(prisma);
    const store = await createTestStore(prisma, seller.id);
    const product = await createTestProduct(prisma, store.id, {
      cakeSizeOptions: ["미니", "1호", "2호"].map((displayName) => ({
        id: displayName,
        visible: "ENABLE",
        displayName,
        lengthCm: 15,
        price: 0,
      })),
      customOptions: [
        {
          id: "flavor",
          type: "SINGLE_SELECT",
          name: "맛",
          required: true,
          visible: "ENABLE",
          choices: ["초코", "바닐라"].map((label) => ({
            id: label,
            label,
            price: 0,
            visible: "ENABLE",
          })),
        },
      ],
    });
    const service = new SellerOrderInsightsService(prisma);
    const user = { sub: seller.id } as JwtVerifiedPayload;
    const order = (
      consumerId: string,
      createdAt: Date,
      overrides: Partial<Prisma.OrderUncheckedCreateInput> = {},
      pick?: { size: string; flavor: string },
    ) =>
      createTestOrder(
        prisma,
        { consumerId, productId: product.id, storeId: store.id },
        {
          orderStatus: "PICKUP_COMPLETED",
          createdAt,
          ...(pick && {
            orderItems: {
              create: {
                sizeDisplayName: pick.size,
                quantity: 1,
                itemPrice: 30000,
                selectedOptions: [
                  {
                    optionId: "flavor",
                    type: "SINGLE_SELECT",
                    name: "맛",
                    choices: [{ id: pick.flavor, label: pick.flavor, price: 0 }],
                    price: 0,
                  },
                ],
              },
            },
          }),
          ...overrides,
        },
      );
    const insights = () => service.getInsights({ storeId: store.id, ...WEEK }, user);
    return { prisma, store, product, service, user, order, insights };
  }

  it("많이 고른 크기·맛, 며칠 전에 예약했는지, 다시 온 손님은 픽업 완료 주문으로 센다", async () => {
    const { prisma, order, insights } = await setup();
    const [regular, newcomer, canceler] = [
      await createTestConsumer(prisma),
      await createTestConsumer(prisma),
      await createTestConsumer(prisma),
    ];
    // 기간 앞에도 산 손님, 기간 안에 처음 온 손님
    await order(regular.id, kst("2026-12-20"), { pickupDate: kst("2026-12-24") });
    await order(
      regular.id,
      kst("2027-01-11", "00:10"),
      { pickupDate: kst("2027-01-14") },
      { size: "1호", flavor: "초코" },
    );
    await order(
      newcomer.id,
      kst("2027-01-13"),
      { pickupDate: kst("2027-01-16") },
      { size: "1호", flavor: "바닐라" },
    );
    // 기간 뒤에 또 산 것은 이 기간의 "다시 온 손님"이 아니다
    await order(newcomer.id, kst("2027-01-18", "00:10"), { pickupDate: kst("2027-01-20") });
    // 취소·진행 중인 주문은 빼고 센다
    await order(
      canceler.id,
      kst("2027-01-13"),
      { orderStatus: "CANCEL_COMPLETED", userCancelReason: "사유", pickupDate: kst("2027-01-14") },
      { size: "2호", flavor: "초코" },
    );
    await order(
      canceler.id,
      kst("2027-01-13"),
      { orderStatus: "CONFIRMED", pickupDate: kst("2027-01-14") },
      { size: "2호", flavor: "초코" },
    );

    const result = await insights();
    expect(result.sizes).toEqual([
      { label: "1호", orders: 2 },
      { label: "미니", orders: 0 },
      { label: "2호", orders: 0 },
    ]);
    expect(result.options).toEqual([
      { label: "초코", orders: 1 },
      { label: "바닐라", orders: 1 },
    ]);
    expect(result.leadDays).toEqual([0, 0, 0, 2, 0, 0, 0, 0]);
    expect(result.returning).toEqual({ customers: 2, returningCustomers: 1 });
  });

  it("취소한 이유: 주문마다 하나, 자동 취소된 뒤 환불을 알린 주문은 입금 안 됨으로 센다", async () => {
    const { prisma, order, insights } = await setup();
    const { id } = await createTestConsumer(prisma);
    const at = kst("2027-01-13");
    await order(id, at, { orderStatus: "CANCEL_COMPLETED", userCancelReason: "일정이 바뀜" });
    await order(id, at, { orderStatus: "CANCEL_REFUND_PENDING", refundRequestReason: "일정" });
    await order(id, at, { orderStatus: "CANCEL_COMPLETED", paymentPendingExpiredAt: at });
    await order(id, at, {
      orderStatus: "CANCEL_REFUND_PENDING",
      paymentPendingExpiredAt: at,
      refundRequestReason: "늦게 입금했어요",
    });
    await order(id, at, { orderStatus: "CANCEL_COMPLETED", sellerCancelReason: "재료가 없음" });
    await order(id, at, {
      orderStatus: "CANCEL_REFUND_COMPLETED",
      sellerCancelRefundPendingReason: "재료가 없음",
    });
    await order(id, at, { orderStatus: "CANCEL_COMPLETED", reservationExpiredAt: at });
    await order(id, at, { orderStatus: "CONFIRMED" });
    await order(id, kst("2027-01-18"), {
      orderStatus: "CANCEL_COMPLETED",
      userCancelReason: "기간 밖",
    });

    const { cancels } = await insights();
    expect(cancels).toEqual({ customer: 2, unpaid: 2, seller: 2, unconfirmed: 1 });
  });

  it("견적: 기간에 받은 요청이 어디까지 갔는지. 사장님께 보이지 않은 요청(차단한 손님)은 세지 않는다", async () => {
    const { prisma, store, product, order, insights } = await setup();
    const consumer = await createTestConsumer(prisma);
    const shop = await prisma.shop.create({ data: { storeId: store.id, name: store.name } });
    const thread = await prisma.chatThread.create({
      data: { consumerId: consumer.id, shopId: shop.id },
    });
    const ask = async (createdAt: Date, quoted: boolean, arrived = true) => {
      const request = await prisma.quoteRequest.create({
        data: {
          consumerId: consumer.id,
          pickupDate: "2027-02-10",
          pickupStartAt: kst("2027-02-10"),
          deadlineAt: kst("2027-02-10", "11:00"),
          size: "NO1",
          quantity: 1,
          budgetMin: 30000,
          stores: { create: { storeId: store.id, name: store.name, createdAt } },
        },
        include: { stores: true },
      });
      if (arrived) {
        await prisma.chatMessage.create({
          data: {
            threadId: thread.id,
            clientId: request.id,
            sender: "CONSUMER",
            kind: "QUOTE_REQUEST",
            refQuoteRequestId: request.id,
            createdAt,
          },
        });
      }
      if (!quoted) return null;
      return prisma.quote.create({
        data: {
          quoteRequestId: request.id,
          targetId: request.stores[0].id,
          source: "SELLER",
          unitPrice: 45000,
          similarity: "SIMILAR",
        },
      });
    };
    await ask(kst("2027-01-12"), false);
    await ask(kst("2027-01-12"), false, false);
    await ask(kst("2027-01-12"), true);
    const quote = await ask(kst("2027-01-13"), true);
    await ask(kst("2027-01-10"), true); // 기간 앞
    // 예약했다가 취소하고 다시 예약해도 한 건이다
    for (const orderStatus of ["CANCEL_COMPLETED", "CONFIRMED"] as const) {
      await order(consumer.id, kst("2027-01-14"), {
        orderStatus,
        productId: null,
        quoteId: quote!.id,
      });
    }

    const { quotes } = await insights();
    expect(quotes).toEqual({ received: 3, sent: 2, reserved: 1 });
    expect(product.id).toBeTruthy();
  });

  it("주문이 없어도 지금 상품의 크기·맛을 0으로 보이고, 많이 팔린 상품도 내 상품을 0으로 보인다", async () => {
    const { prisma, store, product, user, insights } = await setup();
    const result = await insights();
    expect(result.sizes).toEqual([
      { label: "미니", orders: 0 },
      { label: "1호", orders: 0 },
      { label: "2호", orders: 0 },
    ]);
    expect(result.options.map((row) => row.label)).toEqual(["초코", "바닐라"]);
    expect(result.leadDays).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
    expect(result.returning).toEqual({ customers: 0, returningCustomers: 0 });
    expect(result.quotes).toEqual({ received: 0, sent: 0, reserved: 0 });
    expect(result.cancels).toEqual({ customer: 0, unpaid: 0, seller: 0, unconfirmed: 0 });

    const orders = await new SellerOrderStatisticsService(prisma).getOverview(
      { storeId: store.id, ...WEEK },
      user,
    );
    expect(orders.topProductsByRevenue).toEqual([
      { productId: product.id, productName: product.name, revenue: 0, orderCount: 0 },
    ]);
  });

  it("다른 사장님의 스토어는 볼 수 없고, 날짜가 거꾸로면 400이다", async () => {
    const { store, service, user } = await setup();
    const { user: other } = await setup();
    const query = { storeId: store.id, ...WEEK };
    await expect(service.getInsights(query, other)).rejects.toThrow(ForbiddenException);
    await expect(service.getInsights({ ...query, startDate: "2027-01-18" }, user)).rejects.toThrow(
      BadRequestException,
    );
  });
});
