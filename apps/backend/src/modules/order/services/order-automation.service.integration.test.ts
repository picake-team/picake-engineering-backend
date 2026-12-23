import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { OrderStatus } from "@apps/backend/modules/order/constants/order.constants";
import { OrderAutomationService } from "@apps/backend/modules/order/services/order-automation.service";
import type { OrderLifecycleHookService } from "@apps/backend/modules/order/services/order-lifecycle-hook.service";
import { ORDER_STATUS_TRANSITION_SOURCE } from "@apps/backend/modules/order/types/order-lifecycle.types";
import { AuthWithdrawService } from "@apps/backend/modules/auth/services/auth-withdraw.service";
import { AUDIENCE } from "@apps/backend/modules/auth/constants/auth.constants";
import type { AuthAppleOauthService } from "@apps/backend/modules/auth/services/auth-apple-oauth.service";
import type { AuthKakaoOauthService } from "@apps/backend/modules/auth/services/auth-kakao-oauth.service";
import type { QuoteRequestCleanupService } from "@apps/backend/modules/quote-request/services/quote-request-cleanup.service";
import type { ChatCleanupService } from "@apps/backend/modules/chat/services/chat-cleanup.service";
import { getTestPrisma } from "@apps/backend/test/integration/db";
import {
  createTestConsumer,
  createTestOrder,
  createTestProduct,
  createTestSeller,
  createTestStore,
} from "@apps/backend/test/integration/factories";
import { createNotificationOrderDispatchNoopMock } from "@apps/backend/test/mocks";

/**
 * 가게가 픽업 날이 지나도록 확인하지 않은 예약신청 자동 취소(2026-11-16)를 실제 Postgres로 확인한다.
 * 답이 없는 예약신청이 "진행 중"으로 남아 손님이 탈퇴하지 못하던 문제.
 */
describe("확인하지 않은 예약신청 자동 취소 (integration)", () => {
  const DAY = 24 * 60 * 60 * 1000;
  // 시각을 고정한다(오전 9시 기준이라 하루 중 언제 돌리느냐에 따라 결과가 달라지지 않게): 2026-11-20 10:30 KST
  const NOW = new Date("2026-11-20T01:30:00.000Z");
  const at = (ms: number) => new Date(NOW.getTime() + ms);
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  async function setup() {
    const prisma = getTestPrisma();
    const seller = await createTestSeller(prisma);
    const store = await createTestStore(prisma, seller.id);
    const product = await createTestProduct(prisma, store.id);
    const consumer = await createTestConsumer(prisma);
    const refs = { consumerId: consumer.id, productId: product.id, storeId: store.id };
    const afterOrderStatusTransition = vi.fn();
    const automation = new OrderAutomationService(
      prisma,
      { afterOrderStatusTransition } as unknown as OrderLifecycleHookService,
      createNotificationOrderDispatchNoopMock(),
    );
    return { prisma, refs, consumer, automation, afterOrderStatusTransition };
  }

  it("배치: 픽업 날이 지난 예약신청은 취소완료(reservationExpiredAt)로, 어제 픽업은 알리고 오래된 건 조용히", async () => {
    const { prisma, refs, automation, afterOrderStatusTransition } = await setup();
    // 어제(11-19) 14:00 픽업 → 오늘 09:00(한국 시간)에 만료, 만료된 지 1시간 반이라 알림
    const yesterday = await createTestOrder(prisma, refs, {
      orderStatus: OrderStatus.RESERVATION_REQUESTED,
      pickupDate: new Date("2026-11-19T05:00:00.000Z"),
    });
    // 몇 달 전 픽업 → 알림 없이 취소
    const old = await createTestOrder(prisma, refs, {
      orderStatus: OrderStatus.RESERVATION_REQUESTED,
      pickupDate: at(-120 * DAY),
    });
    // 아직 오지 않은 픽업은 그대로
    const future = await createTestOrder(prisma, refs, {
      orderStatus: OrderStatus.RESERVATION_REQUESTED,
      pickupDate: at(2 * DAY),
    });
    // 오늘 아침 픽업(11-20 08:00 KST)은 다음 날 아침까지 그대로 — 손님이 날짜를 바꿀 수 있는 동안
    const todayMorning = await createTestOrder(prisma, refs, {
      orderStatus: OrderStatus.RESERVATION_REQUESTED,
      pickupDate: new Date("2026-11-19T23:00:00.000Z"),
    });
    // 사장님이 이미 확인한 주문은 이 규칙과 상관없다(예약확정 → 픽업대기 규칙만)
    const confirmed = await createTestOrder(prisma, refs, {
      orderStatus: OrderStatus.PAYMENT_COMPLETED,
      pickupDate: at(-DAY),
    });

    await automation.runBatchTransitions();

    const rows = await prisma.order.findMany({
      where: { id: { in: [yesterday.id, old.id, future.id, confirmed.id, todayMorning.id] } },
      select: { id: true, orderStatus: true, reservationExpiredAt: true, canceledAt: true },
    });
    const byId = new Map(rows.map((r) => [r.id, r]));
    for (const id of [yesterday.id, old.id]) {
      expect(byId.get(id)?.orderStatus).toBe(OrderStatus.CANCEL_COMPLETED);
      expect(byId.get(id)?.reservationExpiredAt).toBeInstanceOf(Date);
      expect(byId.get(id)?.canceledAt).toBeInstanceOf(Date);
    }
    expect(byId.get(future.id)?.orderStatus).toBe(OrderStatus.RESERVATION_REQUESTED);
    expect(byId.get(future.id)?.reservationExpiredAt).toBeNull();
    expect(byId.get(todayMorning.id)?.orderStatus).toBe(OrderStatus.RESERVATION_REQUESTED);
    expect(byId.get(confirmed.id)?.orderStatus).toBe(OrderStatus.PAYMENT_COMPLETED);

    const notified = afterOrderStatusTransition.mock.calls.map((c) => c[0]);
    expect(notified).toContainEqual({
      orderId: yesterday.id,
      fromStatus: OrderStatus.RESERVATION_REQUESTED,
      toStatus: OrderStatus.CANCEL_COMPLETED,
      source: ORDER_STATUS_TRANSITION_SOURCE.AUTOMATION_BATCH,
    });
    expect(notified.some((p) => p.orderId === old.id)).toBe(false);

    // 다시 돌려도 두 번 바꾸거나 두 번 알리지 않는다
    afterOrderStatusTransition.mockClear();
    await automation.runBatchTransitions();
    expect(afterOrderStatusTransition.mock.calls.some((c) => c[0].orderId === yesterday.id)).toBe(
      false,
    );
  });

  it("조회(sync): 주문을 열 때도 같은 규칙으로 취소한다", async () => {
    const { prisma, refs, automation, afterOrderStatusTransition } = await setup();
    const order = await createTestOrder(prisma, refs, {
      orderStatus: OrderStatus.RESERVATION_REQUESTED,
      pickupDate: at(-DAY),
    });

    await automation.syncOrderLifecycleById(order.id);

    const row = await prisma.order.findUnique({ where: { id: order.id } });
    expect(row?.orderStatus).toBe(OrderStatus.CANCEL_COMPLETED);
    expect(afterOrderStatusTransition).toHaveBeenCalledWith(
      expect.objectContaining({
        orderId: order.id,
        source: ORDER_STATUS_TRANSITION_SOURCE.AUTOMATION_SYNC,
      }),
    );
  });

  it("조회(sync)는 픽업 안내를 보내되 다 보낼 때까지 기다리지 않는다(바깥이 느리면 주문 화면이 같이 늦어져서, 12-23)", async () => {
    const { prisma, refs } = await setup();
    const order = await createTestOrder(prisma, refs, {
      orderStatus: OrderStatus.CONFIRMED,
      createdAt: at(-3 * DAY),
      pickupDate: at(20 * 60 * 60 * 1000),
    });
    let release!: () => void;
    const dispatch = createNotificationOrderDispatchNoopMock();
    vi.mocked(dispatch.handlePickupReminder).mockReturnValue(
      new Promise<void>((resolve) => {
        release = resolve;
      }),
    );
    const automation = new OrderAutomationService(
      prisma,
      { afterOrderStatusTransition: vi.fn() } as unknown as OrderLifecycleHookService,
      dispatch,
    );

    const result = await Promise.race([
      automation.syncOrderLifecycleById(order.id).then(() => "done"),
      new Promise((resolve) => setTimeout(() => resolve("waited"), 1000)),
    ]);
    release();

    expect(result).toBe("done");
    expect(dispatch.handlePickupReminder).toHaveBeenCalledWith(order.id);
    const row = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(row.pickupReminderSentAt).not.toBeNull();
  });

  it("읽은 뒤 손님이 픽업 날짜를 바꿨으면 취소하지 않는다(날짜도 조건으로 저장)", async () => {
    const { prisma, refs, automation, afterOrderStatusTransition } = await setup();
    const order = await createTestOrder(prisma, refs, {
      orderStatus: OrderStatus.RESERVATION_REQUESTED,
      pickupDate: new Date("2026-11-18T05:00:00.000Z"),
    });
    // 목록에서 읽어 둔 줄(옛 날짜)
    const stale = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    // 그사이 손님이 날짜를 바꿈
    await prisma.order.update({
      where: { id: order.id },
      data: { pickupDate: new Date("2026-11-25T05:00:00.000Z") },
    });

    const changed = await automation.syncLoadedOrders([stale]);

    expect(changed).toBe(false);
    const row = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(row.orderStatus).toBe(OrderStatus.RESERVATION_REQUESTED);
    expect(afterOrderStatusTransition).not.toHaveBeenCalled();
  });

  it("답이 없던 예약신청이 취소되면 손님이 탈퇴할 수 있다", async () => {
    const { prisma, refs, consumer, automation } = await setup();
    await createTestOrder(prisma, refs, {
      orderStatus: OrderStatus.RESERVATION_REQUESTED,
      pickupDate: at(-30 * DAY),
    });
    const withdraw = new AuthWithdrawService(
      prisma,
      { revokeToken: vi.fn() } as unknown as AuthAppleOauthService,
      { unlink: vi.fn() } as unknown as AuthKakaoOauthService,
      { revoke: vi.fn() } as any,
      {
        deleteAllForConsumer: vi.fn().mockResolvedValue({ requests: 0, photoUrls: [] }),
      } as unknown as QuoteRequestCleanupService,
      {
        deleteAllForConsumer: vi.fn().mockResolvedValue({ messages: 0, photoUrls: [] }),
      } as unknown as ChatCleanupService,
      { deleteAllForSeller: vi.fn().mockResolvedValue({ orders: 0, photos: 0 }) } as any,
      { deleteFilesByUrl: vi.fn().mockResolvedValue(0) } as any,
    );

    await expect(withdraw.withdraw(AUDIENCE.CONSUMER, consumer.id, "테스트")).rejects.toThrow();

    await automation.runBatchTransitions();
    await withdraw.withdraw(AUDIENCE.CONSUMER, consumer.id, "테스트");

    const row = await prisma.consumer.findUnique({ where: { id: consumer.id } });
    expect(row?.withdrawnAt).toBeInstanceOf(Date);
  });

  it("예시 가게(예시 스토어·심사용 가게)의 예시 주문은 배치·즉시 처리 모두 그대로 둔다(기획 I-117, 12-22)", async () => {
    const { prisma, automation, afterOrderStatusTransition } = await setup();
    const HOUR = 60 * 60 * 1000;
    const results: Record<string, string> = {};
    for (const businessNo of ["DEMO-STORE", "REVIEW-STORE"]) {
      const seller = await createTestSeller(prisma);
      const store = await createTestStore(prisma, seller.id, { businessNo });
      const product = await createTestProduct(prisma, store.id);
      const consumer = await createTestConsumer(prisma);
      const refs = { consumerId: consumer.id, productId: product.id, storeId: store.id };
      // 실제 가게였다면 모두 바뀌었을 주문: 픽업 날이 지난 예약신청·픽업 시각이 지난 예약확정·입금 마감이 지난 입금대기
      const request = await createTestOrder(prisma, refs, {
        orderStatus: OrderStatus.RESERVATION_REQUESTED,
        pickupDate: at(-3 * DAY),
      });
      const confirmed = await createTestOrder(prisma, refs, {
        orderStatus: OrderStatus.CONFIRMED,
        pickupDate: at(-DAY),
      });
      const payment = await createTestOrder(prisma, refs, {
        orderStatus: OrderStatus.PAYMENT_PENDING,
        paymentPendingAt: at(-13 * HOUR),
        paymentPendingDeadlineAt: at(-HOUR),
        pickupDate: at(2 * DAY),
      });

      await automation.runBatchTransitions();
      await automation.syncOrderLifecycleById(request.id);
      await automation.syncOrderLifecycleById(payment.id);
      const loaded = await prisma.order.findMany({ where: { storeId: store.id } });
      expect(await automation.syncLoadedOrders(loaded)).toBe(false);

      for (const o of [request, confirmed, payment]) {
        const row = await prisma.order.findUniqueOrThrow({ where: { id: o.id } });
        results[`${businessNo}:${o.orderStatus}`] = row.orderStatus;
      }
    }

    expect(results).toEqual({
      "DEMO-STORE:RESERVATION_REQUESTED": OrderStatus.RESERVATION_REQUESTED,
      "DEMO-STORE:CONFIRMED": OrderStatus.CONFIRMED,
      "DEMO-STORE:PAYMENT_PENDING": OrderStatus.PAYMENT_PENDING,
      "REVIEW-STORE:RESERVATION_REQUESTED": OrderStatus.RESERVATION_REQUESTED,
      "REVIEW-STORE:CONFIRMED": OrderStatus.CONFIRMED,
      "REVIEW-STORE:PAYMENT_PENDING": OrderStatus.PAYMENT_PENDING,
    });
    expect(afterOrderStatusTransition).not.toHaveBeenCalled();
  });
});
