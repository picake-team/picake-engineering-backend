import { OrderStatus } from "@apps/backend/modules/order/constants/order.constants";
import {
  ORDER_STATUS_TRANSITION_SOURCE,
  type OrderStatusTransitionPayload,
  type OrderStatusTransitionSource,
} from "@apps/backend/modules/order/types/order-lifecycle.types";
import type {
  OrderAutoCancelReason,
  OrderOpsAlert,
} from "@apps/backend/modules/ops-alert/ops-alert-message.util";

/**
 * 운영자 주문 알림(디스코드 【PICAKE】운영)의 때를 정하는 규칙. 서버를 다시 켜도 같은 답이 나오게 주문 줄의 값으로만 정한다.
 */

const HOUR_MS = 60 * 60 * 1000;
const KST_OFFSET_MS = 9 * HOUR_MS;

/** "사장님 미확인" 알림: 픽업 24시간 전에 아직 확인 전이면 알린다 */
export const UNCONFIRMED_ALERT_PICKUP_LEAD_MS = 24 * HOUR_MS;
/** 픽업 하루 안에 들어온 신청은 신청 1시간 뒤(사장님이 볼 틈) */
export const UNCONFIRMED_ALERT_MIN_AGE_MS = HOUR_MS;
/** 한국 시각 22시~다음 날 8시에 걸리면 8시로 미룬다(운영자가 밤에 사장님께 연락할 수 없어서) */
const QUIET_START_HOUR_KST = 22;
const QUIET_END_HOUR_KST = 8;
/** 미루는 최대 길이(22시 → 8시 = 10시간) — DB에서 후보를 넓게 읽을 때 쓴다 */
export const UNCONFIRMED_ALERT_MAX_DEFER_MS = 10 * HOUR_MS;

/** 5분 칸. 서버 시계(epoch) 기준 경계라 서버를 다시 켜도 칸이 같다 */
export const OPS_SCAN_BUCKET_MS = 5 * 60 * 1000;

/** 한국 시각으로 조용한 시간(22~8시)이면 그다음 8시(한국)로, 아니면 그대로 */
export function deferPastQuietHours(ms: number): number {
  const kst = new Date(ms + KST_OFFSET_MS);
  const hour = kst.getUTCHours();
  if (hour >= QUIET_END_HOUR_KST && hour < QUIET_START_HOUR_KST) return ms;
  const eightAmKstThatDay =
    Date.UTC(kst.getUTCFullYear(), kst.getUTCMonth(), kst.getUTCDate(), QUIET_END_HOUR_KST) -
    KST_OFFSET_MS;
  return hour >= QUIET_START_HOUR_KST ? eightAmKstThatDay + 24 * HOUR_MS : eightAmKstThatDay;
}

/** 기준 시각을 밤이면 아침 8시로 미룬 알림 시각(ms). 픽업 전에 알릴 수 없으면 null */
function alertTimeFrom(base: number, pickup: number): number | null {
  if (base >= pickup) return null;
  const deferred = deferPastQuietHours(base);
  return deferred < pickup ? deferred : base;
}

/**
 * 이 예약신청의 "사장님 미확인" 알림 시각.
 * - 기본은 픽업 24시간 전, 신청이 그보다 늦으면 신청 1시간 뒤
 * - 그 시각이 지난 뒤에 손님이 예약을 바꿨으면(픽업을 앞당김 등) 바꾼 1시간 뒤에 다시 — 앞당긴 픽업의 알림 시각이
 *   이미 지나 빠지지 않게(12-12 검토). 예약신청 주문을 바꾸는 것은 손님의 예약 수정(픽업 날짜·상품)뿐이라
 *   마지막으로 바뀐 시각(updatedAt)으로 안다
 * - 한국 시각 밤(22~8시)에 걸리면 아침 8시로 미룬다. 미루면 픽업이 지나 버리는 때(새벽 픽업)는 미루지 않는다
 * - 픽업 전에 알릴 수 없으면(픽업 1시간 안에 들어오거나 바뀐 신청) null — 사장님은 지난 픽업을 확인할 수 없다(기획 P-07)
 */
export function unconfirmedAlertAt(order: {
  createdAt: Date;
  updatedAt: Date;
  pickupDate: Date | null;
}): Date | null {
  if (!order.pickupDate) return null;
  const pickup = order.pickupDate.getTime();
  const first = alertTimeFrom(
    Math.max(
      pickup - UNCONFIRMED_ALERT_PICKUP_LEAD_MS,
      order.createdAt.getTime() + UNCONFIRMED_ALERT_MIN_AGE_MS,
    ),
    pickup,
  );
  const updated = order.updatedAt.getTime();
  const at =
    first !== null && updated >= first
      ? alertTimeFrom(updated + UNCONFIRMED_ALERT_MIN_AGE_MS, pickup)
      : first;
  return at === null ? null : new Date(at);
}

/** 그 시각 이하에서 가장 가까운 5분 경계(ms) */
export function scanBoundaryAtOrBefore(ms: number): number {
  return Math.floor(ms / OPS_SCAN_BUCKET_MS) * OPS_SCAN_BUCKET_MS;
}

/** (from, to] 칸에 들어가는지 — 칸끼리 겹치지 않아 한 알림 시각은 한 칸에만 든다 */
export function isInScanWindow(at: Date, from: Date, to: Date): boolean {
  return at.getTime() > from.getTime() && at.getTime() <= to.getTime();
}

const AUTO_CANCEL_SOURCES: ReadonlySet<OrderStatusTransitionSource> = new Set([
  ORDER_STATUS_TRANSITION_SOURCE.AUTOMATION_BATCH,
  ORDER_STATUS_TRANSITION_SOURCE.AUTOMATION_SYNC,
  ORDER_STATUS_TRANSITION_SOURCE.USER_ACTION_PAYMENT_EXPIRED,
]);

export type OrderOpsTransitionKind =
  | { type: "NEW" }
  | { type: "AUTO_CANCELED"; reason: OrderAutoCancelReason };

/** 상태 전환 중 운영자에게 알릴 것: 새 예약신청, 자동 취소(사장님 미확인·입금 마감). 나머지는 null */
export function classifyOrderOpsTransition(
  payload: Pick<OrderStatusTransitionPayload, "fromStatus" | "toStatus" | "source">,
): OrderOpsTransitionKind | null {
  if (payload.fromStatus === null && payload.toStatus === OrderStatus.RESERVATION_REQUESTED) {
    return { type: "NEW" };
  }
  if (
    payload.toStatus === OrderStatus.CANCEL_COMPLETED &&
    AUTO_CANCEL_SOURCES.has(payload.source)
  ) {
    if (payload.fromStatus === OrderStatus.RESERVATION_REQUESTED) {
      return { type: "AUTO_CANCELED", reason: "SELLER_UNCONFIRMED" };
    }
    if (payload.fromStatus === OrderStatus.PAYMENT_PENDING) {
      // 손님이 마감 뒤에 "입금 완료"를 눌러 취소된 것은 실제로 입금했을 수 있어 따로 알린다.
      // 먼저 자동 취소된 주문에 뒤늦게 누른 것은 입금자명을 남길 때 따로 알린다(OrderOpsAlertService.handleLatePaymentClaim)
      return {
        type: "AUTO_CANCELED",
        reason:
          payload.source === ORDER_STATUS_TRANSITION_SOURCE.USER_ACTION_PAYMENT_EXPIRED
            ? "PAYMENT_CLAIMED_LATE"
            : "PAYMENT_EXPIRED",
      };
    }
  }
  return null;
}

/** 알림 재료로 읽는 주문 칸(손님 이름·연락처·주소는 읽지 않는다) */
export const ORDER_OPS_ALERT_SELECT = {
  id: true,
  orderNumber: true,
  storeId: true,
  storeName: true,
  productName: true,
  totalQuantity: true,
  totalPrice: true,
  pickupDate: true,
  quoteId: true,
  createdAt: true,
  updatedAt: true,
  store: { select: { name: true, businessNo: true } },
} as const;

export interface OrderOpsAlertRow {
  id: string;
  orderNumber: string;
  storeId: string;
  storeName: string | null;
  productName: string | null;
  totalQuantity: number;
  totalPrice: number;
  pickupDate: Date | null;
  quoteId: string | null;
  createdAt: Date;
  updatedAt: Date;
  store: { name: string; businessNo: string };
}

export function toOrderOpsAlert(row: OrderOpsAlertRow): OrderOpsAlert {
  return {
    orderId: row.id,
    orderNumber: row.orderNumber,
    storeId: row.storeId,
    // 주문 때 이름을 남겨 두지만, 없으면 지금 가게 이름
    storeName: row.storeName || row.store.name,
    productName: row.productName,
    totalQuantity: row.totalQuantity,
    totalPrice: row.totalPrice,
    pickupDate: row.pickupDate,
    fromQuote: row.quoteId !== null,
    createdAt: row.createdAt,
  };
}
