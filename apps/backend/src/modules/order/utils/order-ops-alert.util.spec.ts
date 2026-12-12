import { describe, expect, it } from "vitest";
import { OrderStatus } from "@apps/backend/modules/order/constants/order.constants";
import { ORDER_STATUS_TRANSITION_SOURCE } from "@apps/backend/modules/order/types/order-lifecycle.types";
import {
  classifyOrderOpsTransition,
  deferPastQuietHours,
  isInScanWindow,
  OPS_SCAN_BUCKET_MS,
  scanBoundaryAtOrBefore,
  toOrderOpsAlert,
  unconfirmedAlertAt,
} from "@apps/backend/modules/order/utils/order-ops-alert.util";

/** 한국 시각 "2026-12-24T14:00" → Date */
const kst = (local: string) => new Date(`${local}:00+09:00`);
/** 마지막 수정 시각을 주지 않으면 신청한 그대로(바꾼 적 없음) */
const alertAt = (createdAt: Date, pickupDate: Date | null, updatedAt: Date = createdAt) =>
  unconfirmedAlertAt({ createdAt, updatedAt, pickupDate });

describe("사장님 미확인 알림 시각", () => {
  it("미리 들어온 예약은 픽업 24시간 전(낮)", () => {
    expect(alertAt(kst("2026-12-20T10:00"), kst("2026-12-24T14:00"))).toEqual(
      kst("2026-12-23T14:00"),
    );
  });

  it("픽업 하루 안에 들어온 신청은 신청 1시간 뒤", () => {
    expect(alertAt(kst("2026-12-24T10:00"), kst("2026-12-24T15:00"))).toEqual(
      kst("2026-12-24T11:00"),
    );
  });

  it("밤(22~8시)에 걸리면 아침 8시로 미룬다", () => {
    // 23:30 신청 → 신청 1시간 뒤 00:30 → 08:00
    expect(alertAt(kst("2026-12-23T23:30"), kst("2026-12-24T13:00"))).toEqual(
      kst("2026-12-24T08:00"),
    );
    // 픽업 23시 → 하루 전 23시 → 다음 날 08:00
    expect(alertAt(kst("2026-12-20T10:00"), kst("2026-12-24T23:00"))).toEqual(
      kst("2026-12-24T08:00"),
    );
  });

  it("미루면 픽업이 지나 버리는 새벽 픽업은 미루지 않는다", () => {
    expect(alertAt(kst("2026-12-24T01:00"), kst("2026-12-24T07:00"))).toEqual(
      kst("2026-12-24T02:00"),
    );
  });

  it("픽업 전에 알릴 수 없으면(픽업 1시간 안에 들어온 신청) 알리지 않는다", () => {
    expect(alertAt(kst("2026-12-24T11:30"), kst("2026-12-24T12:00"))).toBeNull();
    expect(alertAt(kst("2026-12-24T11:30"), null)).toBeNull();
  });

  it("알림 시각이 지난 뒤 손님이 픽업을 앞당기면 바꾼 1시간 뒤(12-12 검토: 전에는 지난 시각이라 빠졌다)", () => {
    // 12-30 픽업을 12-24 10:00에 12-24 20:00으로 앞당김 → 새 픽업 24시간 전(12-23 20:00)은 이미 지남 → 11:00
    expect(
      alertAt(kst("2026-12-20T10:00"), kst("2026-12-24T20:00"), kst("2026-12-24T10:00")),
    ).toEqual(kst("2026-12-24T11:00"));
    // 바꾼 1시간 뒤가 밤이면 아침 8시(픽업 전이면)
    expect(
      alertAt(kst("2026-12-20T10:00"), kst("2026-12-25T13:00"), kst("2026-12-24T21:30")),
    ).toEqual(kst("2026-12-25T08:00"));
  });

  it("알림 시각 전에 바꾼 것은 바꾼 픽업의 24시간 전 그대로, 바꾼 1시간 안이 픽업이면 알리지 않는다", () => {
    expect(
      alertAt(kst("2026-12-20T10:00"), kst("2026-12-24T14:00"), kst("2026-12-21T10:00")),
    ).toEqual(kst("2026-12-23T14:00"));
    expect(
      alertAt(kst("2026-12-20T10:00"), kst("2026-12-24T20:00"), kst("2026-12-24T19:30")),
    ).toBeNull();
  });

  it("조용한 시간 판단은 한국 시각 기준", () => {
    expect(deferPastQuietHours(kst("2026-12-24T21:59").getTime())).toBe(
      kst("2026-12-24T21:59").getTime(),
    );
    expect(deferPastQuietHours(kst("2026-12-24T22:00").getTime())).toBe(
      kst("2026-12-25T08:00").getTime(),
    );
    expect(deferPastQuietHours(kst("2026-12-25T07:59").getTime())).toBe(
      kst("2026-12-25T08:00").getTime(),
    );
    expect(deferPastQuietHours(kst("2026-12-25T08:00").getTime())).toBe(
      kst("2026-12-25T08:00").getTime(),
    );
  });
});

describe("5분 칸", () => {
  it("이어진 칸 중 정확히 한 칸에만 든다 — 서버를 다시 켜도 경계가 같다", () => {
    const at = kst("2026-12-23T14:00");
    const start = scanBoundaryAtOrBefore(at.getTime()) - 3 * OPS_SCAN_BUCKET_MS;
    let hits = 0;
    for (let b = start; b < start + 6 * OPS_SCAN_BUCKET_MS; b += OPS_SCAN_BUCKET_MS) {
      if (isInScanWindow(at, new Date(b), new Date(b + OPS_SCAN_BUCKET_MS))) hits += 1;
    }
    expect(hits).toBe(1);
    // 경계에 딱 걸린 시각은 그 경계로 끝나는 칸에 든다 (from, to]
    const boundary = scanBoundaryAtOrBefore(at.getTime());
    expect(boundary).toBe(at.getTime());
    expect(isInScanWindow(at, new Date(boundary - OPS_SCAN_BUCKET_MS), new Date(boundary))).toBe(
      true,
    );
  });
});

describe("알릴 상태 전환", () => {
  const S = ORDER_STATUS_TRANSITION_SOURCE;

  it("주문을 만들면 새 예약 신청", () => {
    expect(
      classifyOrderOpsTransition({
        fromStatus: null,
        toStatus: OrderStatus.RESERVATION_REQUESTED,
        source: S.ORDER_CREATE,
      }),
    ).toEqual({ type: "NEW" });
  });

  it("자동 취소: 예약신청 → 사장님 미확인, 입금대기 → 입금 마감, 마감 뒤 입금 완료 → 따로", () => {
    for (const source of [S.AUTOMATION_BATCH, S.AUTOMATION_SYNC]) {
      expect(
        classifyOrderOpsTransition({
          fromStatus: OrderStatus.RESERVATION_REQUESTED,
          toStatus: OrderStatus.CANCEL_COMPLETED,
          source,
        }),
      ).toEqual({ type: "AUTO_CANCELED", reason: "SELLER_UNCONFIRMED" });
      expect(
        classifyOrderOpsTransition({
          fromStatus: OrderStatus.PAYMENT_PENDING,
          toStatus: OrderStatus.CANCEL_COMPLETED,
          source,
        }),
      ).toEqual({ type: "AUTO_CANCELED", reason: "PAYMENT_EXPIRED" });
    }
    expect(
      classifyOrderOpsTransition({
        fromStatus: OrderStatus.PAYMENT_PENDING,
        toStatus: OrderStatus.CANCEL_COMPLETED,
        source: S.USER_ACTION_PAYMENT_EXPIRED,
      }),
    ).toEqual({ type: "AUTO_CANCELED", reason: "PAYMENT_CLAIMED_LATE" });
  });

  it("사람이 한 취소와 그 밖의 전환은 알리지 않는다", () => {
    expect(
      classifyOrderOpsTransition({
        fromStatus: OrderStatus.RESERVATION_REQUESTED,
        toStatus: OrderStatus.CANCEL_COMPLETED,
        source: S.SELLER_STATUS_UPDATE,
      }),
    ).toBeNull();
    expect(
      classifyOrderOpsTransition({
        fromStatus: OrderStatus.PAYMENT_PENDING,
        toStatus: OrderStatus.CANCEL_COMPLETED,
        source: S.USER_ACTION,
      }),
    ).toBeNull();
    expect(
      classifyOrderOpsTransition({
        fromStatus: OrderStatus.CONFIRMED,
        toStatus: OrderStatus.PICKUP_PENDING,
        source: S.AUTOMATION_BATCH,
      }),
    ).toBeNull();
  });
});

describe("알림 재료", () => {
  it("주문 때 가게 이름이 없으면 지금 가게 이름, 견적 예약 표시", () => {
    const alert = toOrderOpsAlert({
      id: "o1",
      orderNumber: "ORD-20261224-001",
      storeId: "s1",
      storeName: null,
      productName: "딸기 케이크",
      totalQuantity: 1,
      totalPrice: 45000,
      pickupDate: kst("2026-12-24T14:00"),
      quoteId: "q1",
      createdAt: kst("2026-12-20T10:00"),
      updatedAt: kst("2026-12-20T10:00"),
      store: { name: "달콤 공방", businessNo: "1234567890" },
    });
    expect(alert.storeName).toBe("달콤 공방");
    expect(alert.fromQuote).toBe(true);
  });
});
