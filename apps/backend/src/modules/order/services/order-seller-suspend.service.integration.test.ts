import { describe, expect, it, vi } from "vitest";

import {
  ORDER_SELLER_SUSPENDED_CANCEL_REASON,
  OrderStatus,
} from "@apps/backend/modules/order/constants/order.constants";
import type { OrderLifecycleHookService } from "@apps/backend/modules/order/services/order-lifecycle-hook.service";
import { OrderSellerSuspendService } from "@apps/backend/modules/order/services/order-seller-suspend.service";
import { ORDER_STATUS_TRANSITION_SOURCE } from "@apps/backend/modules/order/types/order-lifecycle.types";
import { DEMO_STORE_BUSINESS_NO } from "@apps/backend/modules/store/constants/store.constants";
import { getTestPrisma } from "@apps/backend/test/integration/db";
import {
  createTestConsumer,
  createTestOrder,
  createTestProduct,
  createTestSeller,
  createTestStore,
} from "@apps/backend/test/integration/factories";

/**
 * 사장님을 정지할 때의 진행 중 예약. 전에는 그대로 두어 손님이 정지한 가게의 계좌를 보고 입금 재촉을 받았다(12-22 검토).
 */
describe("OrderSellerSuspendService (integration)", () => {
  async function setup() {
    const prisma = getTestPrisma();
    const consumer = await createTestConsumer(prisma);
    const seller = await createTestSeller(prisma);
    const makeRefs = async (sellerId: string, overrides = {}) => {
      const store = await createTestStore(prisma, sellerId, overrides);
      const product = await createTestProduct(prisma, store.id);
      return { consumerId: consumer.id, productId: product.id, storeId: store.id };
    };
    const refs = await makeRefs(seller.id);
    const order = (orderStatus: OrderStatus, at = refs) =>
      createTestOrder(prisma, at, { orderStatus });
    const hook = { afterOrderStatusTransition: vi.fn() };
    const service = new OrderSellerSuspendService(
      prisma,
      hook as unknown as OrderLifecycleHookService,
    );
    return { prisma, seller, makeRefs, order, hook, service };
  }

  it("입금 전 예약만 취소하고 손님에게 알리며, 입금한 예약은 그대로 두고 수만 센다", async () => {
    const { prisma, seller, order, hook, service } = await setup();
    const requested = await order(OrderStatus.RESERVATION_REQUESTED);
    const waiting = await order(OrderStatus.PAYMENT_PENDING);
    const paid = [
      await order(OrderStatus.PAYMENT_COMPLETED),
      await order(OrderStatus.CONFIRMED),
      await order(OrderStatus.PICKUP_PENDING),
      await order(OrderStatus.CANCEL_REFUND_PENDING),
    ];
    const done = await order(OrderStatus.PICKUP_COMPLETED);

    expect(await service.countOpenOrders(seller.id)).toEqual({ unpaid: 2, paid: 4 });
    expect(await service.cancelUnpaidOrders(seller.id)).toBe(2);

    for (const { id, orderStatus } of [requested, waiting]) {
      const after = await prisma.order.findUniqueOrThrow({ where: { id } });
      expect(after.orderStatus).toBe(OrderStatus.CANCEL_COMPLETED);
      expect(after.canceledAt).not.toBeNull();
      expect(after.sellerCancelReason).toBe(ORDER_SELLER_SUSPENDED_CANCEL_REASON);
      expect(hook.afterOrderStatusTransition).toHaveBeenCalledWith({
        orderId: id,
        fromStatus: orderStatus,
        toStatus: OrderStatus.CANCEL_COMPLETED,
        source: ORDER_STATUS_TRANSITION_SOURCE.SELLER_SUSPENDED,
      });
    }
    for (const { id, orderStatus } of [...paid, done]) {
      const after = await prisma.order.findUniqueOrThrow({ where: { id } });
      expect(after.orderStatus).toBe(orderStatus);
    }
    expect(await service.countOpenOrders(seller.id)).toEqual({ unpaid: 0, paid: 4 });
    // 두 번 눌러도 다시 알리지 않는다
    expect(await service.cancelUnpaidOrders(seller.id)).toBe(0);
    expect(hook.afterOrderStatusTransition).toHaveBeenCalledTimes(2);
  });

  it("다른 사장님 예약과 예시 스토어의 예시 주문은 건드리지 않는다", async () => {
    const { prisma, seller, makeRefs, order, hook, service } = await setup();
    const other = await createTestSeller(prisma);
    const otherOrder = await order(OrderStatus.PAYMENT_PENDING, await makeRefs(other.id));
    const demoOrder = await order(
      OrderStatus.RESERVATION_REQUESTED,
      await makeRefs(seller.id, { businessNo: DEMO_STORE_BUSINESS_NO }),
    );

    expect(await service.countOpenOrders(seller.id)).toEqual({ unpaid: 0, paid: 0 });
    expect(await service.cancelUnpaidOrders(seller.id)).toBe(0);

    for (const { id, orderStatus } of [otherOrder, demoOrder]) {
      const after = await prisma.order.findUniqueOrThrow({ where: { id } });
      expect(after.orderStatus).toBe(orderStatus);
    }
    expect(hook.afterOrderStatusTransition).not.toHaveBeenCalled();
  });
});
