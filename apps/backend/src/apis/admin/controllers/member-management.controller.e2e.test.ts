import request from "supertest";
import { describe, expect, it } from "vitest";

import { NotificationOrderDispatchService } from "@apps/backend/modules/notification/services/notification-order-dispatch.service";
import { OrderStatus } from "@apps/backend/modules/order/constants/order.constants";
import { ORDER_STATUS_TRANSITION_SOURCE } from "@apps/backend/modules/order/types/order-lifecycle.types";
import { setupActAs } from "@apps/backend/test/e2e/act-as.helper";
import { getTestApp } from "@apps/backend/test/e2e/app";
import {
  createTestConsumer,
  createTestOrder,
  createTestProduct,
} from "@apps/backend/test/integration/factories";

/** 사장님 정지를 실제 HTTP로: 확인 창의 수 → 정지 → 손님 알림 → 손님 가게 화면 */
describe("사장님 정지 (e2e)", () => {
  it("입금 전 예약을 취소해 손님에게 알리고, 손님 가게 화면은 예약을 받지 않는다고 알려 준다", async () => {
    const app = getTestApp();
    const t = await setupActAs(app);
    const http = request(app.getHttpServer());
    const consumer = await createTestConsumer(t.prisma);
    const product = await createTestProduct(t.prisma, t.store.id);
    const refs = { consumerId: consumer.id, productId: product.id, storeId: t.store.id };
    const waiting = await createTestOrder(t.prisma, refs, {
      orderStatus: OrderStatus.PAYMENT_PENDING,
    });
    await createTestOrder(t.prisma, refs, { orderStatus: OrderStatus.CONFIRMED });
    const path = `/v1/admin/member-management/sellers/${t.seller.id}`;
    const storePage = () => http.get(`/v1/consumer/store/${t.store.id}`);

    const count = await http.get(`${path}/open-orders`).set("Authorization", t.adminAuth);
    expect(count.body.data).toEqual({ unpaid: 1, paid: 1 });
    expect((await storePage()).body.data.acceptsReservations).toBe(true);

    const suspended = await http
      .patch(`${path}/active`)
      .set("Authorization", t.adminAuth)
      .send({ isActive: false });
    expect(suspended.status).toBe(200);
    expect(suspended.body.data).toMatchObject({ isActive: false, canceledOrderCount: 1 });

    const after = await t.prisma.order.findUniqueOrThrow({ where: { id: waiting.id } });
    expect(after.orderStatus).toBe(OrderStatus.CANCEL_COMPLETED);
    // 시험 앱은 알림을 실제로 보내지 않게 막아 두었다 — 맞는 내용으로 불렀는지만 본다
    expect(
      app.get(NotificationOrderDispatchService).handleOrderStatusTransition,
    ).toHaveBeenCalledWith({
      orderId: waiting.id,
      fromStatus: OrderStatus.PAYMENT_PENDING,
      toStatus: OrderStatus.CANCEL_COMPLETED,
      source: ORDER_STATUS_TRANSITION_SOURCE.SELLER_SUSPENDED,
    });
    const page = await storePage();
    expect(page.status).toBe(200);
    expect(page.body.data.acceptsReservations).toBe(false);

    const list = await http
      .get("/v1/admin/member-management/sellers?excludeSamples=true&status=INACTIVE")
      .set("Authorization", t.adminAuth);
    expect(list.body.data.data.map((s: { id: string }) => s.id)).toEqual([t.seller.id]);
    const missing = await http
      .get("/v1/admin/member-management/sellers/none/open-orders")
      .set("Authorization", t.adminAuth);
    expect(missing.status).toBe(404);
  });
});
