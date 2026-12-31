import { describe, expect, it, vi } from "vitest";

import {
  ORDER_ERROR_MESSAGES,
  OrderStatus,
} from "@apps/backend/modules/order/constants/order.constants";
import { OrderAutomationService } from "@apps/backend/modules/order/services/order-automation.service";
import type { OrderLifecycleHookService } from "@apps/backend/modules/order/services/order-lifecycle-hook.service";
import { OrderUserActionService } from "@apps/backend/modules/order/services/order-user-action.service";
import { StoreBankName } from "@apps/backend/modules/store/constants/store.constants";
import { getTestPrisma } from "@apps/backend/test/integration/db";
import {
  createTestConsumer,
  createTestOrder,
  createTestProduct,
  createTestSeller,
  createTestStore,
} from "@apps/backend/test/integration/factories";
import { createNotificationOrderDispatchNoopMock } from "@apps/backend/test/mocks";
import { decryptBankAccountNumber } from "@apps/backend/common/utils/bank-account-encryption.util";

/**
 * 유닛테스트는 Prisma를 전부 mock 처리해서 "이 상태에서 어떤 예외를 던지는가" 같은
 * 순수 분기 로직만 검증합니다. 여기서는 실제 Postgres에 붙여서, 상태 전환 결과가
 * DB에 정확히 반영되는지(특히 환불 계좌 같은 여러 필드의 원자적 갱신)와,
 * 만료 자동취소처럼 동시에 여러 요청이 몰려도 딱 한 번만 처리되는지를 검증합니다.
 */
/** DB에는 암호문만 있어야 한다. 확인하고 푼 번호를 돌려준다 */
function readAccount(stored: string | null): string | null {
  expect(stored).toMatch(/^enc:v1:/);
  return decryptBankAccountNumber(stored);
}

describe("주문 상태 전이 (취소/환불) (integration)", () => {
  function buildLifecycleHookMock() {
    return {
      afterOrderStatusTransition: vi.fn(),
      afterRefundAccountSubmitted: vi.fn(),
      afterLatePaymentClaim: vi.fn(),
    } as unknown as OrderLifecycleHookService;
  }

  async function setupOrder(overrides: Parameters<typeof createTestOrder>[2] = {}) {
    const prisma = getTestPrisma();
    const seller = await createTestSeller(prisma);
    const store = await createTestStore(prisma, seller.id);
    const product = await createTestProduct(prisma, store.id);
    const consumer = await createTestConsumer(prisma);
    const order = await createTestOrder(
      prisma,
      { consumerId: consumer.id, productId: product.id, storeId: store.id },
      overrides,
    );
    return { prisma, order };
  }

  function buildUserActionService(lifecycleHook = buildLifecycleHookMock()) {
    const prisma = getTestPrisma();
    const notificationDispatch = createNotificationOrderDispatchNoopMock();
    const automation = new OrderAutomationService(prisma, lifecycleHook, notificationDispatch);
    const service = new OrderUserActionService(prisma, automation, lifecycleHook);
    return { service, lifecycleHook };
  }

  it("예약신청 단계에서 미입금 취소하면 취소완료로 전환되고 사유가 저장된다", async () => {
    const { prisma, order } = await setupOrder({ orderStatus: OrderStatus.RESERVATION_REQUESTED });
    const { service } = buildUserActionService();

    await service.cancelBeforePayment(order.id, order.consumerId, {
      reason: "일정이 변경됐어요",
      hasDeposited: false,
    });

    const saved = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(saved.orderStatus).toBe(OrderStatus.CANCEL_COMPLETED);
    expect(saved.userCancelReason).toBe("일정이 변경됐어요");
    // 취소 상세 "취소 일시"(11-16): 취소한 시각이 남는다
    expect(saved.canceledAt).not.toBeNull();
    expect(Math.abs(saved.canceledAt!.getTime() - Date.now())).toBeLessThan(60_000);
  });

  it("입금대기 단계에서 입금했다고 신고하며 취소하면 취소환불대기로 전환되고 환불계좌가 저장된다", async () => {
    const { prisma, order } = await setupOrder({ orderStatus: OrderStatus.PAYMENT_PENDING });
    const { service } = buildUserActionService();

    await service.cancelBeforePayment(order.id, order.consumerId, {
      reason: "이미 입금했어요",
      hasDeposited: true,
      bankName: StoreBankName.KB_KOOKMIN,
      bankAccountNumber: "110-302-1234567",
      accountHolderName: "홍길동",
    });

    const saved = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(saved.orderStatus).toBe(OrderStatus.CANCEL_REFUND_PENDING);
    expect(saved.refundBankName).toBe(StoreBankName.KB_KOOKMIN);
    expect(readAccount(saved.refundBankAccountNumber)).toBe("110-302-1234567");
    expect(saved.refundAccountHolderName).toBe("홍길동");
  });

  it("입금완료 이후 환불을 요청하면 취소환불대기로 전환된다", async () => {
    const { prisma, order } = await setupOrder({ orderStatus: OrderStatus.PAYMENT_COMPLETED });
    const { service } = buildUserActionService();

    await service.requestRefund(order.id, order.consumerId, {
      reason: "마음이 바뀌었어요",
      bankName: StoreBankName.TOSS_BANK,
      bankAccountNumber: "1000-1234-5678",
      accountHolderName: "김철수",
    });

    const saved = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(saved.orderStatus).toBe(OrderStatus.CANCEL_REFUND_PENDING);
    expect(saved.refundRequestReason).toBe("마음이 바뀌었어요");
  });

  it("입금 기한이 지난 주문에 동시에 여러 요청이 몰려도 자동취소는 정확히 한 번만 처리된다", async () => {
    const { prisma, order } = await setupOrder({
      orderStatus: OrderStatus.PAYMENT_PENDING,
      paymentPendingAt: new Date(Date.now() - 60 * 60 * 1000),
      paymentPendingDeadlineAt: new Date(Date.now() - 1000), // 이미 만료됨
    });
    const lifecycleHook = buildLifecycleHookMock();
    const notificationDispatch = createNotificationOrderDispatchNoopMock();
    const automation = new OrderAutomationService(prisma, lifecycleHook, notificationDispatch);

    // syncOrderLifecycleById는 사용자의 여러 액션(입금완료 처리, 취소, 환불 요청 등) 진입 시마다
    // 매번 호출된다. 만료된 같은 주문에 대해 동시에 여러 요청이 들어와도 updateMany의
    // orderStatus 가드(where) 덕분에 실제로는 딱 한 번만 전환·훅 호출이 일어나야 한다.
    await Promise.all(Array.from({ length: 5 }, () => automation.syncOrderLifecycleById(order.id)));

    const saved = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(saved.orderStatus).toBe(OrderStatus.CANCEL_COMPLETED);
    expect(saved.canceledAt).not.toBeNull();
    expect(lifecycleHook.afterOrderStatusTransition).toHaveBeenCalledTimes(1);
  });

  it("입금 마감이 지난 주문에 손님이 입금 완료를 누르면 취소되고 입금자명이 남으며, 운영자 알림 훅(마감 뒤 입금 완료)은 한 번만 불린다(12-12 검토)", async () => {
    const { prisma, order } = await setupOrder({
      orderStatus: OrderStatus.PAYMENT_PENDING,
      paymentPendingAt: new Date(Date.now() - 60 * 60 * 1000),
      paymentPendingDeadlineAt: new Date(Date.now() - 1000), // 이미 만료됨
    });
    const { service, lifecycleHook } = buildUserActionService();

    await expect(
      service.markPaymentCompleted(order.id, order.consumerId, { depositorName: "홍길동" }),
    ).rejects.toThrow(ORDER_ERROR_MESSAGES.PAYMENT_PENDING_EXPIRED);
    // 다시 눌러도(입금자명이 이미 있음) 두 번 알리지 않는다
    await expect(
      service.markPaymentCompleted(order.id, order.consumerId, { depositorName: "홍길동" }),
    ).rejects.toThrow(ORDER_ERROR_MESSAGES.PAYMENT_PENDING_EXPIRED);

    const saved = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(saved.orderStatus).toBe(OrderStatus.CANCEL_COMPLETED);
    expect(saved.paymentPendingExpiredAt).not.toBeNull();
    expect(saved.depositorName).toBe("홍길동");
    // 누르는 순간 자동 취소(입금 마감 알림)가 먼저 일어나고, 입금자명을 남기며 마감 뒤 입금 완료 알림으로 넘긴다
    expect(lifecycleHook.afterOrderStatusTransition).toHaveBeenCalledTimes(1);
    expect(lifecycleHook.afterLatePaymentClaim).toHaveBeenCalledTimes(1);
    expect(lifecycleHook.afterLatePaymentClaim).toHaveBeenCalledWith(order.id);
  });

  it("환불 계좌를 넣는 사이 입금 마감이 지나 취소된 주문에 '입금했어요' 취소를 보내면 계좌가 남고 운영자 알림 훅이 한 번만 불린다(12-22 검토)", async () => {
    const { prisma, order } = await setupOrder({
      orderStatus: OrderStatus.PAYMENT_PENDING,
      paymentPendingAt: new Date(Date.now() - 60 * 60 * 1000),
      paymentPendingDeadlineAt: new Date(Date.now() - 1000), // 이미 만료됨
    });
    const { service, lifecycleHook } = buildUserActionService();
    const deposited = {
      reason: "이미 입금했어요",
      hasDeposited: true,
      bankName: StoreBankName.KB_KOOKMIN,
      bankAccountNumber: "110-302-1234567",
      accountHolderName: "홍길동",
    };

    await expect(
      service.cancelBeforePayment(order.id, order.consumerId, deposited),
    ).rejects.toThrow(ORDER_ERROR_MESSAGES.PAYMENT_PENDING_EXPIRED_CLAIM_SAVED);
    // 다시 보내도 계좌를 덮어쓰거나 두 번 알리지 않는다
    await expect(
      service.cancelBeforePayment(order.id, order.consumerId, {
        ...deposited,
        bankAccountNumber: "999-999-999999",
      }),
    ).rejects.toThrow(ORDER_ERROR_MESSAGES.PAYMENT_PENDING_EXPIRED_CLAIM_SAVED);

    const saved = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(saved.orderStatus).toBe(OrderStatus.CANCEL_COMPLETED);
    expect(saved.paymentPendingExpiredAt).not.toBeNull();
    expect(saved.refundBankName).toBe(StoreBankName.KB_KOOKMIN);
    expect(readAccount(saved.refundBankAccountNumber)).toBe("110-302-1234567");
    expect(saved.refundAccountHolderName).toBe("홍길동");
    expect(saved.refundRequestReason).toBe("이미 입금했어요");
    expect(lifecycleHook.afterLatePaymentClaim).toHaveBeenCalledTimes(1);
    expect(lifecycleHook.afterLatePaymentClaim).toHaveBeenCalledWith(order.id);
  });

  it("계좌를 적는 사이 마감이 지나 화면이 환불 요청으로 보내도 신고와 계좌가 남고, 가게가 취소한 주문은 그대로 막는다(12-23 검토)", async () => {
    const account = {
      reason: "이미 입금했어요",
      bankName: StoreBankName.KB_KOOKMIN,
      bankAccountNumber: "110-302-1234567",
      accountHolderName: "홍길동",
    };
    const { prisma, order } = await setupOrder({
      orderStatus: OrderStatus.PAYMENT_PENDING,
      paymentPendingAt: new Date(Date.now() - 60 * 60 * 1000),
      paymentPendingDeadlineAt: new Date(Date.now() - 1000), // 이미 만료됨
    });
    const { service, lifecycleHook } = buildUserActionService();

    // 화면은 다시 읽은 주문이 입금대기가 아니면 cancel-before-payment 대신 request-refund를 부른다
    await expect(service.requestRefund(order.id, order.consumerId, account)).rejects.toThrow(
      ORDER_ERROR_MESSAGES.PAYMENT_PENDING_EXPIRED_CLAIM_SAVED,
    );
    const saved = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(saved.orderStatus).toBe(OrderStatus.CANCEL_COMPLETED);
    expect(readAccount(saved.refundBankAccountNumber)).toBe("110-302-1234567");
    expect(saved.refundRequestReason).toBe("이미 입금했어요");
    expect(lifecycleHook.afterLatePaymentClaim).toHaveBeenCalledTimes(1);

    const byStore = await setupOrder({ orderStatus: OrderStatus.CANCEL_COMPLETED });
    await expect(
      service.requestRefund(byStore.order.id, byStore.order.consumerId, account),
    ).rejects.toThrow(ORDER_ERROR_MESSAGES.INVALID_USER_ORDER_ACTION);
    const untouched = await prisma.order.findUniqueOrThrow({ where: { id: byStore.order.id } });
    expect(untouched.refundBankAccountNumber).toBeNull();
    expect(lifecycleHook.afterLatePaymentClaim).toHaveBeenCalledTimes(1);
  });

  it("가게가 취소한 주문에 '입금했어요' 취소를 보내면 예전처럼 막히고 계좌를 남기지 않는다(마감 취소만 받음)", async () => {
    const { prisma, order } = await setupOrder({ orderStatus: OrderStatus.CANCEL_COMPLETED });
    const { service, lifecycleHook } = buildUserActionService();

    await expect(
      service.cancelBeforePayment(order.id, order.consumerId, {
        reason: "이미 입금했어요",
        hasDeposited: true,
        bankName: StoreBankName.KB_KOOKMIN,
        bankAccountNumber: "110-302-1234567",
        accountHolderName: "홍길동",
      }),
    ).rejects.toThrow(ORDER_ERROR_MESSAGES.INVALID_USER_ORDER_ACTION);
    const saved = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(saved.refundBankAccountNumber).toBeNull();
    expect(lifecycleHook.afterLatePaymentClaim).not.toHaveBeenCalled();
  });

  it("사장님이 바꾼 환불 대기에 손님이 계좌를 넣으면 저장되고 사장님 알림 훅이 불린다(고치면 '고쳤어요')", async () => {
    const { prisma, order } = await setupOrder({ orderStatus: OrderStatus.CANCEL_REFUND_PENDING });
    const { service, lifecycleHook } = buildUserActionService();
    const account = {
      bankName: StoreBankName.KB_KOOKMIN,
      bankAccountNumber: "12345678901234",
      accountHolderName: "김손님",
    };

    await service.submitRefundAccount(order.id, order.consumerId, account as any);
    await service.submitRefundAccount(order.id, order.consumerId, {
      ...account,
      bankAccountNumber: "99998888777766",
    } as any);

    const saved = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(readAccount(saved.refundBankAccountNumber)).toBe("99998888777766");
    expect(lifecycleHook.afterRefundAccountSubmitted).toHaveBeenNthCalledWith(1, order.id, false);
    expect(lifecycleHook.afterRefundAccountSubmitted).toHaveBeenNthCalledWith(2, order.id, true);
    // 같은 계좌를 또 보내면(두 번 누름·응답 놓침) 사장님에게 또 알리지 않는다(12-23 검토)
    await service.submitRefundAccount(order.id, order.consumerId, {
      ...account,
      bankAccountNumber: "99998888777766",
    } as any);
    expect(lifecycleHook.afterRefundAccountSubmitted).toHaveBeenCalledTimes(2);
    // 상태는 그대로라 상태 알림은 없다
    expect(lifecycleHook.afterOrderStatusTransition).not.toHaveBeenCalled();
  });

  it("환불을 요청한 시각이 취소 시각으로 남고, 그 뒤 손님이 계좌를 고쳐도 그대로다(11-16)", async () => {
    const { prisma, order } = await setupOrder({ orderStatus: OrderStatus.PAYMENT_COMPLETED });
    const { service } = buildUserActionService();
    const account = {
      bankName: StoreBankName.TOSS_BANK,
      bankAccountNumber: "1000-1234-5678",
      accountHolderName: "김철수",
    };

    await service.requestRefund(order.id, order.consumerId, {
      reason: "마음이 바뀌었어요",
      ...account,
    });
    const requested = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(requested.canceledAt).not.toBeNull();

    await service.submitRefundAccount(order.id, order.consumerId, {
      ...account,
      bankAccountNumber: "1000-9999-0000",
    } as any);
    const after = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(readAccount(after.refundBankAccountNumber)).toBe("1000-9999-0000");
    expect(after.canceledAt?.toISOString()).toBe(requested.canceledAt?.toISOString());
  });
});
