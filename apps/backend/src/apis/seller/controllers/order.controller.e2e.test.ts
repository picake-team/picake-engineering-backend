import { PrismaService } from "@apps/backend/infra/database/prisma.service";
import { AUDIENCE } from "@apps/backend/modules/auth/constants/auth.constants";
import { JwtUtil } from "@apps/backend/modules/auth/utils/jwt.util";
import {
  ORDER_ERROR_MESSAGES,
  OrderStatus,
} from "@apps/backend/modules/order/constants/order.constants";
import { getTestApp } from "@apps/backend/test/e2e/app";
import {
  createTestConsumer,
  createTestOrder,
  createTestProduct,
  createTestSeller,
  createTestStore,
} from "@apps/backend/test/integration/factories";
import request from "supertest";
import { describe, expect, it } from "vitest";

/**
 * 사장님이 예약을 확인하며 금액을 더하면(기획 F-26) 사장님·손님 화면이 받는 값까지 같은지
 * 실제 HTTP 요청으로 확인한다.
 */
describe("PATCH /v1/seller/orders/:id/status — 추가 금액 (e2e)", () => {
  async function setup() {
    const app = getTestApp();
    const prisma = app.get(PrismaService);
    const jwt = app.get(JwtUtil);
    const seller = await createTestSeller(prisma);
    const store = await createTestStore(prisma, seller.id);
    const product = await createTestProduct(prisma, store.id);
    const consumer = await createTestConsumer(prisma);
    const order = await createTestOrder(
      prisma,
      { consumerId: consumer.id, productId: product.id, storeId: store.id },
      { totalPrice: 70000, pickupDate: new Date(Date.now() + 5 * 86400_000) },
    );
    const sellerToken = await jwt.generateAccessToken({ sub: seller.id, aud: AUDIENCE.SELLER });
    const consumerToken = await jwt.generateAccessToken({
      sub: consumer.id,
      aud: AUDIENCE.CONSUMER,
    });
    const http = request(app.getHttpServer());
    const sellerGet = async () =>
      (
        await http
          .get(`/v1/seller/orders/${order.id}`)
          .set("Authorization", `Bearer ${sellerToken}`)
          .expect(200)
      ).body.data;
    const consumerGet = async () =>
      (
        await http
          .get(`/v1/consumer/orders/${order.id}`)
          .set("Authorization", `Bearer ${consumerToken}`)
          .expect(200)
      ).body.data;
    const patch = (body: object) =>
      http
        .patch(`/v1/seller/orders/${order.id}/status`)
        .set("Authorization", `Bearer ${sellerToken}`)
        .send(body);
    return { prisma, order, sellerGet, consumerGet, patch };
  }

  it("화면이 받은 updatedAt을 그대로 돌려보내 확인하면 사장님·손님 응답에 같은 금액과 내용이 나온다", async () => {
    const { sellerGet, consumerGet, patch } = await setup();
    const before = await sellerGet();
    expect(before).toMatchObject({ totalPrice: 70000, extraPrice: 0, extraPriceReason: null });

    const res = await patch({
      orderStatus: OrderStatus.PAYMENT_PENDING,
      extraPrice: 8000,
      extraPriceReason: "장미 다섯 송이 추가",
      expectedUpdatedAt: before.updatedAt,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);

    const expected = {
      orderStatus: OrderStatus.PAYMENT_PENDING,
      totalPrice: 78000,
      extraPrice: 8000,
      extraPriceReason: "장미 다섯 송이 추가",
    };
    expect(await sellerGet()).toMatchObject(expected);
    expect(await consumerGet()).toMatchObject(expected);
  });

  it("그사이 예약이 바뀌었으면 400과 까닭을 주고 금액은 그대로 둔다", async () => {
    const { prisma, order, sellerGet, patch } = await setup();
    const before = await sellerGet();
    await prisma.order.update({ where: { id: order.id }, data: { totalPrice: 90000 } });
    const res = await patch({
      orderStatus: OrderStatus.PAYMENT_PENDING,
      extraPrice: 8000,
      extraPriceReason: "꽃 추가",
      expectedUpdatedAt: before.updatedAt,
    });
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toContain(ORDER_ERROR_MESSAGES.RESERVATION_CHANGED);
    expect(await sellerGet()).toMatchObject({
      orderStatus: OrderStatus.RESERVATION_REQUESTED,
      totalPrice: 90000,
      extraPrice: 0,
    });
  });

  it("한도를 넘긴 금액은 한국어로 막는다", async () => {
    const { patch } = await setup();
    const res = await patch({
      orderStatus: OrderStatus.PAYMENT_PENDING,
      extraPrice: 1_000_001,
      extraPriceReason: "꽃 추가",
    });
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toContain(ORDER_ERROR_MESSAGES.EXTRA_PRICE_INVALID);
  });
});
