import { formatBankLabel } from "@apps/backend/common/utils/bank-label.util";
import { cutText } from "@apps/backend/common/utils/storable-text.util";
import { OrderStatus } from "@apps/backend/modules/order/constants/order.constants";
import type { OrderStatusTransitionPayload } from "@apps/backend/modules/order/types/order-lifecycle.types";
import { USER_ORDER_ALIMTALK_TEMPLATE_IDS } from "@apps/backend/modules/notification/constants/user-order-alimtalk.constants";
import { buildUserOrderAlimtalkLinkVariables } from "@apps/backend/modules/notification/utils/user-order-alimtalk-link.util";
import {
  isAdminStatusUpdate,
  isPaymentExpiredCancelSource,
  isReservationRequestedOnCreate,
  isSellerStatusUpdate,
  isSellerSuspended,
} from "@apps/backend/modules/notification/utils/user-order-notification-transition.util";

/**
 * 알림톡 #{취소사유}에 넣는 사장님 글은 잘라 넣는다 — 서버는 2,000자까지 받는데(PC 화면은 제한이 없었음) 카카오 알림톡
 * 본문 1,000자 한도를 넘으면 거절돼 손님에게 취소 안내가 가지 않았다(11-16 검토). 템플릿 나머지 글을 빼고도 남게 300자.
 */
export const ALIMTALK_REASON_MAX = 300;
export function clipReason(reason: string | null | undefined): string {
  const text = (reason ?? "").trim();
  return text.length > ALIMTALK_REASON_MAX ? `${cutText(text, ALIMTALK_REASON_MAX - 1)}…` : text;
}

export interface UserOrderAlimtalkPayload {
  templateId: string;
  /** 템플릿 치환 변수 (키는 `#{변수명}` 형식, 등록된 템플릿과 정확히 일치해야 함) */
  variables: Record<string, string>;
}

/** 알림톡 변수 구성에 필요한 주문 정보 */
export interface UserOrderAlimtalkOrderInfo {
  /** 구매자 web-user 기본 URL (`PUBLIC_USER_DOMAIN`, `https://` 포함) */
  publicUserDomain: string;
  orderId: string;
  orderNumber: string;
  storeName: string | null;
  consumerName: string | null;
  /** 주문 시 입력한 예약자명 (`reservationContactName`) */
  reservationContactName: string | null;
  /** 상품 ID. 견적으로 만든 예약은 null(후기를 받지 않아 후기 유도 알림톡을 보내지 않는다) */
  productId?: string | null;
  productName: string | null;
  totalPrice: number;
  /** 사장님이 예약을 확인하며 더한 추가 금액(totalPrice에 들어 있음)과 내용 */
  extraPrice: number;
  extraPriceReason: string | null;
  pickupDate: Date | null;
  pickupRoadAddress: string | null;
  pickupAddress: string | null;
  pickupDetailAddress: string | null;
  pickupLatitude: number | null;
  pickupLongitude: number | null;
  /** 입금 마감 시각 (입금대기 템플릿의 `#{입금마감}`) */
  paymentPendingDeadlineAt: Date | null;
  storeBankName: string | null;
  storeBankAccountNumber: string | null;
  storeAccountHolderName: string | null;
  /** 판매자 취소 사유 (취소완료-판매자 템플릿의 `#{취소사유}`) */
  sellerCancelReason: string | null;
  /** 판매자 취소환불대기 사유 (취소환불대기 템플릿의 `#{취소사유}`) */
  sellerCancelRefundPendingReason: string | null;
}

/** 일시를 알림톡 표시용 문자열로 변환합니다. (예: 2026년 6월 28일 14:30) */
function formatDateTime(date: Date | null): string {
  if (!date) return "미정";
  return new Intl.DateTimeFormat("ko-KR", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    // hour12: false만 쓰면 일부 ICU가 자정대(00:00~00:59)를 "24:00~24:59"로 표시한다.
    hourCycle: "h23",
  }).format(date);
}

/** 금액을 천 단위 콤마 + 원 형식으로 변환합니다. (예: 140000 → 140,000원) */
function formatPrice(price: number): string {
  return `${new Intl.NumberFormat("ko-KR").format(price)}원`;
}

/** 픽업 주소 문자열을 조합합니다. (도로명 우선, 상세주소 결합) */
function buildPickupAddress(order: UserOrderAlimtalkOrderInfo): string {
  const base = order.pickupRoadAddress || order.pickupAddress || "";
  return order.pickupDetailAddress ? `${base} ${order.pickupDetailAddress}`.trim() : base;
}

function buildCommonVariables(order: UserOrderAlimtalkOrderInfo): Record<string, string> | null {
  const linkVariables = buildUserOrderAlimtalkLinkVariables(order.publicUserDomain, order.orderId);
  if (!linkVariables) return null;

  return {
    ...linkVariables,
    "#{고객명}": order.consumerName ?? "고객",
    "#{스토어명}": order.storeName ?? "",
    "#{주문번호}": order.orderNumber,
    "#{상품명}": order.productName ?? "",
  };
}

/**
 * 템플릿4 픽업 24시간 전 안내 알림톡 페이로드.
 * - 상태 전환과 무관하게 배치/동기화에서 호출합니다.
 * - 길찾기 버튼은 `#{위도}`, `#{경도}`, `#{스토어명}`을 사용합니다.
 */
export function buildPickupReminderAlimtalkPayload(
  order: UserOrderAlimtalkOrderInfo,
): UserOrderAlimtalkPayload | null {
  const base = buildCommonVariables(order);
  if (!base) return null;

  const templateId = USER_ORDER_ALIMTALK_TEMPLATE_IDS.PICKUP_PENDING;
  if (!templateId) return null;

  const 예약자명 = order.reservationContactName ?? order.consumerName ?? "고객";

  return {
    templateId,
    variables: {
      ...base,
      "#{예약자명}": 예약자명,
      "#{픽업일시}": formatDateTime(order.pickupDate),
      "#{픽업주소}": buildPickupAddress(order),
      "#{위도}": order.pickupLatitude != null ? String(order.pickupLatitude) : "",
      "#{경도}": order.pickupLongitude != null ? String(order.pickupLongitude) : "",
    },
  };
}

/**
 * 재입금 안내(입금 마감 3시간 전) 알림톡 페이로드.
 * - 상태 전환과 무관하게 배치/동기화에서 호출합니다.
 * - 계좌 정보(#{은행명}·#{계좌번호}·#{예금주})는 입금대기(템플릿2)와 동일하게 채웁니다.
 */
export function buildPaymentReminderAlimtalkPayload(
  order: UserOrderAlimtalkOrderInfo,
): UserOrderAlimtalkPayload | null {
  const base = buildCommonVariables(order);
  if (!base) return null;

  const templateId = USER_ORDER_ALIMTALK_TEMPLATE_IDS.PAYMENT_REMINDER;
  if (!templateId) return null;

  return { templateId, variables: { ...base, ...buildPaymentPendingVariables(order) } };
}

/** 입금대기 템플릿(2·2-1)이 같이 쓰는 변수: 결제금액·입금 마감·입금 계좌 */
function buildPaymentPendingVariables(order: UserOrderAlimtalkOrderInfo): Record<string, string> {
  return {
    "#{결제금액}": formatPrice(order.totalPrice),
    "#{입금마감}": formatDateTime(order.paymentPendingDeadlineAt),
    "#{은행명}": formatBankLabel(order.storeBankName),
    "#{계좌번호}": order.storeBankAccountNumber ?? "",
    "#{예금주}": order.storeAccountHolderName ?? "",
  };
}

/**
 * 템플릿2-1 입금대기(추가 금액) 페이로드. 추가 금액을 더하지 않았거나 템플릿이 등록되지 않았으면 null.
 * 카카오 승인 전일 수 있어, 보내는 쪽이 승인됐는지 확인하고 아니면 템플릿2(`buildUserOrderAlimtalkPayload`)를 쓴다.
 */
export function buildPaymentPendingExtraAlimtalkPayload(
  payload: Pick<OrderStatusTransitionPayload, "toStatus">,
  order: UserOrderAlimtalkOrderInfo,
): UserOrderAlimtalkPayload | null {
  if (payload.toStatus !== OrderStatus.PAYMENT_PENDING) return null;
  if (order.extraPrice <= 0 || !order.extraPriceReason) return null;
  const templateId = USER_ORDER_ALIMTALK_TEMPLATE_IDS.PAYMENT_PENDING_EXTRA;
  const base = buildCommonVariables(order);
  if (!templateId || !base) return null;
  return {
    templateId,
    variables: {
      ...base,
      ...buildPaymentPendingVariables(order),
      "#{추가금액}": formatPrice(order.extraPrice),
      "#{추가내용}": order.extraPriceReason,
    },
  };
}

/**
 * 주문 상태 전환 → 구매자 알림톡 페이로드(템플릿 ID + 변수).
 *
 * - 템플릿 ID가 비어 있거나(미등록) 매핑이 없는 상태·케이스는 `null`을 반환해 발송을 건너뜁니다.
 * - WL 버튼 URL 형식·등록 가이드는 `USER_ORDER_ALIMTALK_BUTTON_URLS` 참고.
 * - 픽업 24시간 전 안내는 상태 전환이 아니라 `buildPickupReminderAlimtalkPayload`로 발송합니다.
 */
export function buildUserOrderAlimtalkPayload(
  payload: Pick<OrderStatusTransitionPayload, "fromStatus" | "toStatus" | "source">,
  order: UserOrderAlimtalkOrderInfo,
  now: Date = new Date(),
): UserOrderAlimtalkPayload | null {
  const base = buildCommonVariables(order);
  if (!base) return null;

  const T = USER_ORDER_ALIMTALK_TEMPLATE_IDS;

  const 결제금액 = formatPrice(order.totalPrice);
  const 픽업일시 = formatDateTime(order.pickupDate);
  const 픽업주소 = buildPickupAddress(order);

  const emit = (
    templateId: string,
    variables: Record<string, string>,
  ): UserOrderAlimtalkPayload | null => (templateId ? { templateId, variables } : null);

  switch (payload.toStatus) {
    // 템플릿1 예약신청 (주문 직후)
    case OrderStatus.RESERVATION_REQUESTED: {
      if (!isReservationRequestedOnCreate(payload)) return null;
      return emit(T.RESERVATION_REQUESTED, {
        ...base,
        "#{결제금액}": 결제금액,
        "#{픽업일시}": 픽업일시,
        "#{픽업주소}": 픽업주소,
      });
    }

    // 템플릿2 입금대기 (판매자 예약 확인)
    case OrderStatus.PAYMENT_PENDING: {
      return emit(T.PAYMENT_PENDING, { ...base, ...buildPaymentPendingVariables(order) });
    }

    // 템플릿3 예약확정 (판매자 확정)
    case OrderStatus.CONFIRMED: {
      // 픽업이 이미 지났으면 보내지 않는다 — 입금완료를 확정하지 않은 채 손님이 받아 간 뒤 정리로 누르면
      // "예약이 확정되었습니다 … 픽업 전날 안내"가 뒤늦게 갔다(P-07이 지난 예약신청 확인을 막은 까닭과 같음, 12-22 검토)
      if (order.pickupDate && order.pickupDate.getTime() <= now.getTime()) return null;
      return emit(T.CONFIRMED, {
        ...base,
        "#{결제금액}": 결제금액,
        "#{픽업일시}": 픽업일시,
        "#{픽업주소}": 픽업주소,
      });
    }

    // 템플릿4 픽업 안내는 픽업 24시간 전 배치에서 발송 (상태 전환 시 미발송)
    case OrderStatus.PICKUP_PENDING:
      return null;

    // 템플릿5 픽업완료 (판매자 처리)
    case OrderStatus.PICKUP_COMPLETED: {
      // M-05는 후기 유도([후기 작성하기])라, 후기를 받지 않는 견적 예약(상품 없음, 운영자 11-13)에는 보내지 않는다.
      // 앱 안 알림 "픽업이 완료됐어요"는 그대로 간다
      if (order.productId === null) return null;
      return emit(T.PICKUP_COMPLETED, { ...base });
    }

    // 템플릿6·7 취소완료 (입금 마감 초과 자동 / 판매자 취소)
    case OrderStatus.CANCEL_COMPLETED: {
      if (isPaymentExpiredCancelSource(payload)) {
        return emit(T.CANCEL_COMPLETED_PAYMENT_EXPIRED, { ...base });
      }
      // 사장님이 정지돼 취소된 예약도 같은 템플릿("스토어 사정으로 취소") — 까닭 칸에 입금하지 말라는 글이 들어간다
      if (isSellerStatusUpdate(payload) || isSellerSuspended(payload)) {
        return emit(T.CANCEL_COMPLETED_BY_SELLER, {
          ...base,
          "#{취소사유}": clipReason(order.sellerCancelReason),
        });
      }
      // 사용자 직접 취소(입금 전)는 본인 액션이라 발송하지 않음.
      // 가게가 확인하지 않은 예약신청 자동 취소(2026-11-16)도 승인된 템플릿이 없어 알림톡은 보내지 않는다(앱 알림·푸시만)
      return null;
    }

    // 템플릿8 취소환불대기 (판매자 환불 진행 — 사용자 요청은 본인 액션이라 발송하지 않음)
    // 템플릿8-1 운영자가 취소완료를 되돌림(입금 확인): 손님이 모르는 변화라 알리고 환불 계좌를 받는다
    case OrderStatus.CANCEL_REFUND_PENDING: {
      if (isAdminStatusUpdate(payload)) {
        return emit(T.CANCEL_REFUND_PENDING_BY_ADMIN, { ...base, "#{결제금액}": 결제금액 });
      }
      if (!isSellerStatusUpdate(payload)) return null;
      return emit(T.CANCEL_REFUND_PENDING_BY_SELLER, {
        ...base,
        "#{결제금액}": 결제금액,
        "#{픽업일시}": 픽업일시,
        "#{취소사유}": clipReason(order.sellerCancelRefundPendingReason),
      });
    }

    // 템플릿9 취소환불완료 (판매자 환불 완료)
    case OrderStatus.CANCEL_REFUND_COMPLETED: {
      return emit(T.CANCEL_REFUND_COMPLETED, {
        ...base,
        "#{결제금액}": 결제금액,
      });
    }

    default:
      return null;
  }
}
