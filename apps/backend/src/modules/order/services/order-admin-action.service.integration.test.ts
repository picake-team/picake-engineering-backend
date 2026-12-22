import { BadRequestException } from "@nestjs/common";
import { describe, expect, it, vi } from "vitest";

import { OrderStatus } from "@apps/backend/modules/order/constants/order.constants";
import { OrderAdminActionService } from "@apps/backend/modules/order/services/order-admin-action.service";
import type { OrderLifecycleHookService } from "@apps/backend/modules/order/services/order-lifecycle-hook.service";
import {
  REVIEW_STORE_BUSINESS_NO,
  StoreBankName,
} from "@apps/backend/modules/store/constants/store.constants";
import { getTestPrisma } from "@apps/backend/test/integration/db";
import {
  createTestConsumer,
  createTestOrder,
  createTestProduct,
  createTestSeller,
  createTestStore,
} from "@apps/backend/test/integration/factories";

/**
 * 운영자 "취소환불대기로 되돌리기"(F-46·P-24)를 실제 Postgres로 확인한다.
 * 후보 목록과 같은 조건만 받는다 — 입금 안내가 나간 적 없는 자동 취소(가게 미확인)·심사용 가게 주문은 막는다(12-22 검토).
 */
describe("OrderAdminActionService.revertToRefundPending (integration)", () => {
  async function setup(storeOverrides: Record<string, unknown> = {}) {
    const prisma = getTestPrisma();
    const seller = await createTestSeller(prisma);
    const store = await createTestStore(prisma, seller.id, storeOverrides);
    const product = await createTestProduct(prisma, store.id);
    const consumer = await createTestConsumer(prisma);
    const refs = { consumerId: consumer.id, productId: product.id, storeId: store.id };
    const hook = { afterOrderStatusTransition: vi.fn() };
    const service = new OrderAdminActionService(
      prisma,
      hook as unknown as OrderLifecycleHookService,
    );
    return { prisma, refs, service, hook };
  }

  it("입금 기한이 지나 취소된 주문은 되돌리고 알림 훅을 부른다", async () => {
    const { prisma, refs, service, hook } = await setup();
    const order = await createTestOrder(prisma, refs, {
      orderStatus: OrderStatus.CANCEL_COMPLETED,
      paymentPendingExpiredAt: new Date(),
    });

    await service.revertToRefundPending(order.id, { reason: "통장에 입금 확인" });

    const after = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(after.orderStatus).toBe(OrderStatus.CANCEL_REFUND_PENDING);
    expect(hook.afterOrderStatusTransition).toHaveBeenCalledTimes(1);
  });

  it("가게가 확인하지 않아 자동 취소된 예약신청(입금 안내가 나간 적 없음)은 되돌리지 않는다", async () => {
    const { prisma, refs, service, hook } = await setup();
    const order = await createTestOrder(prisma, refs, {
      orderStatus: OrderStatus.CANCEL_COMPLETED,
      reservationExpiredAt: new Date(),
    });

    await expect(
      service.revertToRefundPending(order.id, { reason: "잘못 누름" }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect((await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).orderStatus).toBe(
      OrderStatus.CANCEL_COMPLETED,
    );
    expect(hook.afterOrderStatusTransition).not.toHaveBeenCalled();
  });

  it("심사용 가게의 예시 주문은 되돌리지 않는다", async () => {
    const { prisma, refs, service, hook } = await setup({ businessNo: REVIEW_STORE_BUSINESS_NO });
    const order = await createTestOrder(prisma, refs, {
      orderStatus: OrderStatus.CANCEL_COMPLETED,
    });

    await expect(
      service.revertToRefundPending(order.id, { reason: "잘못 누름" }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(hook.afterOrderStatusTransition).not.toHaveBeenCalled();
  });

  it("환불 후보 목록: 입금자명이나 환불 계좌를 남긴 주문이 먼저 온다(마감과 겹친 '이미 입금했어요'는 계좌만 남음, 12-23 검토)", async () => {
    const { prisma, refs, service } = await setup();
    const canceled = { orderStatus: OrderStatus.CANCEL_COMPLETED };
    const claim = await createTestOrder(prisma, refs, {
      ...canceled,
      refundBankName: StoreBankName.KB_KOOKMIN,
      refundBankAccountNumber: "110-302-1234567",
    });
    const plain = await createTestOrder(prisma, refs, canceled);
    const named = await createTestOrder(prisma, refs, { ...canceled, depositorName: "홍길동" });

    const { data } = await service.listRefundCandidates({ page: 1, limit: 10 });
    expect(data.map((order) => order.id)).toEqual([named.id, claim.id, plain.id]);
  });
});
