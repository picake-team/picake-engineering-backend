import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PrismaService } from "@apps/backend/infra/database/prisma.service";
import type { OpsAlertService } from "@apps/backend/modules/ops-alert/ops-alert.service";
import { OrderStatus } from "@apps/backend/modules/order/constants/order.constants";
import { OrderOpsAlertService } from "@apps/backend/modules/order/services/order-ops-alert.service";
import { ORDER_STATUS_TRANSITION_SOURCE } from "@apps/backend/modules/order/types/order-lifecycle.types";
import { OPS_SCAN_BUCKET_MS } from "@apps/backend/modules/order/utils/order-ops-alert.util";
import {
  DEMO_STORE_BUSINESS_NO,
  REVIEW_STORE_BUSINESS_NO,
  SAMPLE_STORE_BUSINESS_NOS,
} from "@apps/backend/modules/store/constants/store.constants";

const kst = (local: string) => new Date(`${local}:00+09:00`);

function row(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: "o1",
    orderNumber: "ORD-20261224-001",
    storeId: "s1",
    storeName: "달콤 공방",
    productName: "딸기 케이크",
    totalQuantity: 1,
    totalPrice: 45000,
    // 알림 시각 = 픽업 24시간 전 = 12-23 14:00
    pickupDate: kst("2026-12-24T14:00"),
    quoteId: null,
    createdAt: kst("2026-12-20T10:00"),
    updatedAt: kst("2026-12-20T10:00"),
    store: { name: "달콤 공방", businessNo: "1234567890" },
    ...overrides,
  };
}

function setup(rows: ReturnType<typeof row>[] = [row()], enabled = true) {
  const findMany = vi.fn().mockResolvedValue(rows);
  const findUnique = vi.fn().mockResolvedValue(rows[0] ?? null);
  const prisma = { order: { findMany, findUnique } } as unknown as PrismaService;
  // 보냈으면 true(OpsAlertService.send) — 실패는 false로 흉내 낸다
  const ops = {
    isEnabled: enabled,
    notifyOrderUnconfirmed: vi.fn().mockResolvedValue(true),
    notifyNewOrder: vi.fn().mockResolvedValue(true),
    notifyOrderAutoCanceled: vi.fn().mockResolvedValue(true),
  };
  const service = new OrderOpsAlertService(prisma, ops as unknown as OpsAlertService);
  service.sendGapMs = 0;
  return { service, ops, findMany, findUnique };
}

/** 알림 시각(12-23 14:00)이 든 칸을 끝내는 경계 = 14:00 자체 */
const alertBoundary = kst("2026-12-23T14:00").getTime();

describe("OrderOpsAlertService — 사장님 미확인(5분 칸)", () => {
  beforeEach(() => vi.clearAllMocks());

  it("알림 시각이 든 칸에서 한 번 보내고, 다음 칸들에서는 다시 보내지 않는다", async () => {
    const { service, ops } = setup();
    await service.tick(alertBoundary - OPS_SCAN_BUCKET_MS + 1_000); // 13:55 칸: 아직
    expect(ops.notifyOrderUnconfirmed).not.toHaveBeenCalled();
    await service.tick(alertBoundary + 2_000); // (13:55, 14:00] 칸
    expect(ops.notifyOrderUnconfirmed).toHaveBeenCalledTimes(1);
    await service.tick(alertBoundary + OPS_SCAN_BUCKET_MS + 2_000);
    await service.tick(alertBoundary + 2 * OPS_SCAN_BUCKET_MS + 2_000);
    expect(ops.notifyOrderUnconfirmed).toHaveBeenCalledTimes(1);
  });

  it("서버를 다시 켜도(새 인스턴스) 다음 경계부터라 다시 보내지 않는다", async () => {
    const first = setup();
    await first.service.tick(alertBoundary + 2_000);
    expect(first.ops.notifyOrderUnconfirmed).toHaveBeenCalledTimes(1);
    // 14:02에 배포 → 새 서버는 14:05 경계에서 처음 돈다: (14:00, 14:05] 칸만 본다
    const restarted = setup();
    await restarted.service.tick(alertBoundary + OPS_SCAN_BUCKET_MS + 1_000);
    expect(restarted.ops.notifyOrderUnconfirmed).not.toHaveBeenCalled();
  });

  it("읽기가 실패하면 다음 차례에 같은 구간을 다시 보고, 한 번만 보낸다", async () => {
    const { service, ops, findMany } = setup();
    findMany.mockRejectedValueOnce(new Error("db down"));
    await service.tick(alertBoundary + 2_000); // (13:55, 14:00] 칸 읽기 실패
    expect(ops.notifyOrderUnconfirmed).not.toHaveBeenCalled();
    await service.tick(alertBoundary + OPS_SCAN_BUCKET_MS + 2_000); // (13:55, 14:05]를 다시 봄
    expect(ops.notifyOrderUnconfirmed).toHaveBeenCalledTimes(1);
    await service.tick(alertBoundary + 2 * OPS_SCAN_BUCKET_MS + 2_000);
    expect(ops.notifyOrderUnconfirmed).toHaveBeenCalledTimes(1);
    const where = findMany.mock.calls[1][0].where;
    expect(where.orderStatus).toBe(OrderStatus.RESERVATION_REQUESTED);
    expect(where.store).toEqual({ businessNo: { notIn: SAMPLE_STORE_BUSINESS_NOS } });
  });

  it("같은 구간을 다시 볼 때(앞서 일부 보낸 뒤 실패) 보낸 주문은 건너뛰고 못 보낸 것만 다시 보낸다", async () => {
    const { service, ops } = setup([row(), row({ id: "o2" })]);
    ops.notifyOrderUnconfirmed
      .mockResolvedValueOnce(true) // o1 보냄
      .mockResolvedValueOnce(false); // o2는 디스코드 실패(OpsAlertService가 한 번 더 해 봄) → 이 칸은 다시 본다
    await service.tick(alertBoundary + 2_000);
    expect(ops.notifyOrderUnconfirmed).toHaveBeenCalledTimes(2);
    await service.tick(alertBoundary + OPS_SCAN_BUCKET_MS + 2_000); // (13:55, 14:05]
    expect(ops.notifyOrderUnconfirmed).toHaveBeenCalledTimes(3);
    expect(ops.notifyOrderUnconfirmed.mock.calls[2][0]).toMatchObject({ orderId: "o2" });
    await service.tick(alertBoundary + 2 * OPS_SCAN_BUCKET_MS + 2_000);
    expect(ops.notifyOrderUnconfirmed).toHaveBeenCalledTimes(3);
  });

  it("손님이 알림 시각 뒤에 픽업을 앞당기면 바꾼 1시간 뒤 칸에서 알린다(12-12 검토)", async () => {
    // 12-23 15:00에 픽업을 12-24 10:00으로 앞당김 → 새 픽업 24시간 전(12-23 10:00)은 이미 지남 → 바꾼 1시간 뒤 12-23 16:00
    const changed = row({
      pickupDate: kst("2026-12-24T10:00"),
      updatedAt: kst("2026-12-23T15:00"),
    });
    const { service, ops, findMany } = setup([changed]);
    const changedBoundary = kst("2026-12-23T16:00").getTime();
    await service.tick(changedBoundary - OPS_SCAN_BUCKET_MS + 1_000);
    expect(ops.notifyOrderUnconfirmed).not.toHaveBeenCalled();
    await service.tick(changedBoundary + 1_000);
    expect(ops.notifyOrderUnconfirmed).toHaveBeenCalledTimes(1);
    // 마지막 수정 시각으로도 후보를 읽는다(그 줄이 없으면 오래전 신청·먼 픽업은 읽지 않아 빠진다)
    const or = findMany.mock.calls[1][0].where.OR as Record<string, unknown>[];
    expect(or.some((c) => "updatedAt" in c)).toBe(true);
  });

  it("켤 때 바로 앞 경계까지는 본 것으로 둔다 — 타이머가 경계보다 조금 일찍 깨어도 앞 칸을 다시 보내지 않는다", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(alertBoundary + 2 * 60_000); // 14:02에 켬(이전 서버가 (13:55, 14:00]에서 보냄)
    const { service, ops, findMany } = setup();
    service.onModuleInit();
    await service.tick(alertBoundary + OPS_SCAN_BUCKET_MS - 1); // 14:04:59.999에 일찍 깸
    expect(findMany).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(3 * 60_000); // 14:05 타이머 → (14:00, 14:05]
    expect(findMany).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(OPS_SCAN_BUCKET_MS); // 14:10 → 다음 칸, 계속 돈다
    expect(findMany).toHaveBeenCalledTimes(2);
    expect(ops.notifyOrderUnconfirmed).not.toHaveBeenCalled();
    service.onModuleDestroy();
    await vi.advanceTimersByTimeAsync(3 * OPS_SCAN_BUCKET_MS);
    expect(findMany).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });

  it("한 차례 상한(20건)을 넘으면 나머지는 다음 차례에 보낸다(빠뜨리지 않음)", async () => {
    const rows = Array.from({ length: 21 }, (_, i) => row({ id: `o${i}` }));
    const { service, ops } = setup(rows);
    await service.tick(alertBoundary + 2_000);
    expect(ops.notifyOrderUnconfirmed).toHaveBeenCalledTimes(20);
    await service.tick(alertBoundary + OPS_SCAN_BUCKET_MS + 2_000);
    expect(ops.notifyOrderUnconfirmed).toHaveBeenCalledTimes(21);
    expect(ops.notifyOrderUnconfirmed.mock.calls[20][0]).toMatchObject({ orderId: "o20" });
    await service.tick(alertBoundary + 2 * OPS_SCAN_BUCKET_MS + 2_000);
    expect(ops.notifyOrderUnconfirmed).toHaveBeenCalledTimes(21);
  });

  it("웹후크가 없으면(로컬·테스트) 타이머를 켜지 않는다", () => {
    vi.useFakeTimers();
    const { service, findMany } = setup([row()], false);
    service.onModuleInit();
    vi.advanceTimersByTime(3 * OPS_SCAN_BUCKET_MS);
    expect(findMany).not.toHaveBeenCalled();
    service.onModuleDestroy();
    vi.useRealTimers();
  });
});

describe("OrderOpsAlertService — 상태 전환", () => {
  beforeEach(() => vi.clearAllMocks());

  const flush = () => new Promise((r) => setTimeout(r, 0));

  it("새 예약 신청과 자동 취소를 알린다", async () => {
    const { service, ops } = setup();
    service.handleTransition({
      orderId: "o1",
      fromStatus: null,
      toStatus: OrderStatus.RESERVATION_REQUESTED,
      source: ORDER_STATUS_TRANSITION_SOURCE.ORDER_CREATE,
    });
    service.handleTransition({
      orderId: "o1",
      fromStatus: OrderStatus.RESERVATION_REQUESTED,
      toStatus: OrderStatus.CANCEL_COMPLETED,
      source: ORDER_STATUS_TRANSITION_SOURCE.AUTOMATION_BATCH,
    });
    await flush();
    // 사장님이 확인하지 않으면 다시 알릴 시각(픽업 24시간 전)을 같이 넘긴다
    expect(ops.notifyNewOrder).toHaveBeenCalledWith(
      expect.objectContaining({ orderNumber: "ORD-20261224-001", storeName: "달콤 공방" }),
      kst("2026-12-23T14:00"),
    );
    expect(ops.notifyOrderAutoCanceled).toHaveBeenCalledWith(
      expect.objectContaining({ orderId: "o1" }),
      "SELLER_UNCONFIRMED",
      expect.any(Date),
    );
  });

  it.each([
    ["심사용 가게", REVIEW_STORE_BUSINESS_NO],
    ["예시 스토어", DEMO_STORE_BUSINESS_NO],
  ])("%s는 알리지 않는다", async (name, businessNo) => {
    const { service, ops } = setup([row({ store: { name, businessNo } })]);
    service.handleTransition({
      orderId: "o1",
      fromStatus: null,
      toStatus: OrderStatus.RESERVATION_REQUESTED,
      source: ORDER_STATUS_TRANSITION_SOURCE.ORDER_CREATE,
    });
    await flush();
    expect(ops.notifyNewOrder).not.toHaveBeenCalled();
  });

  it("알릴 전환이 아니거나 웹후크가 없으면 DB도 읽지 않고, 읽기가 실패해도 던지지 않는다", async () => {
    const off = setup([row()], false);
    off.service.handleTransition({
      orderId: "o1",
      fromStatus: null,
      toStatus: OrderStatus.RESERVATION_REQUESTED,
      source: ORDER_STATUS_TRANSITION_SOURCE.ORDER_CREATE,
    });
    const on = setup();
    on.service.handleTransition({
      orderId: "o1",
      fromStatus: OrderStatus.PAYMENT_PENDING,
      toStatus: OrderStatus.CONFIRMED,
      source: ORDER_STATUS_TRANSITION_SOURCE.SELLER_STATUS_UPDATE,
    });
    const broken = setup();
    broken.findUnique.mockRejectedValueOnce(new Error("db down"));
    expect(() =>
      broken.service.handleTransition({
        orderId: "o1",
        fromStatus: null,
        toStatus: OrderStatus.RESERVATION_REQUESTED,
        source: ORDER_STATUS_TRANSITION_SOURCE.ORDER_CREATE,
      }),
    ).not.toThrow();
    await flush();
    expect(off.findUnique).not.toHaveBeenCalled();
    expect(on.findUnique).not.toHaveBeenCalled();
    expect(broken.ops.notifyNewOrder).not.toHaveBeenCalled();
  });
});

describe("OrderOpsAlertService — 마감 뒤 입금 완료(12-12 검토)", () => {
  beforeEach(() => vi.clearAllMocks());

  const flush = () => new Promise((r) => setTimeout(r, 0));
  const expired = (overrides: Partial<Record<string, unknown>> = {}) =>
    row({
      orderStatus: OrderStatus.CANCEL_COMPLETED,
      paymentPendingExpiredAt: kst("2026-12-21T10:00"),
      ...overrides,
    });

  it("입금 마감으로 자동 취소된 주문에 손님이 뒤늦게 누르면 급한 알림을 보낸다", async () => {
    const { service, ops, findUnique } = setup([expired()]);
    service.handleLatePaymentClaim("o1");
    await flush();
    expect(ops.notifyOrderAutoCanceled).toHaveBeenCalledWith(
      expect.objectContaining({ orderId: "o1" }),
      "PAYMENT_CLAIMED_LATE",
      expect.any(Date),
    );
    expect(findUnique.mock.calls[0][0].select).toMatchObject({
      orderStatus: true,
      paymentPendingExpiredAt: true,
    });
  });

  it("사장님·손님이 취소한 주문(자동 취소 아님)과 심사용 가게는 알리지 않고, 웹후크가 없으면 읽지도 않는다", async () => {
    const byPerson = setup([expired({ paymentPendingExpiredAt: null })]);
    byPerson.service.handleLatePaymentClaim("o1");
    const review = setup([
      expired({ store: { name: "심사용", businessNo: REVIEW_STORE_BUSINESS_NO } }),
    ]);
    review.service.handleLatePaymentClaim("o1");
    const off = setup([expired()], false);
    off.service.handleLatePaymentClaim("o1");
    const broken = setup([expired()]);
    broken.findUnique.mockRejectedValueOnce(new Error("db down"));
    expect(() => broken.service.handleLatePaymentClaim("o1")).not.toThrow();
    await flush();
    expect(byPerson.ops.notifyOrderAutoCanceled).not.toHaveBeenCalled();
    expect(review.ops.notifyOrderAutoCanceled).not.toHaveBeenCalled();
    expect(off.findUnique).not.toHaveBeenCalled();
    expect(broken.ops.notifyOrderAutoCanceled).not.toHaveBeenCalled();
  });
});
