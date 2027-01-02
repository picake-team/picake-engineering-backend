import { OrderStatus } from "@apps/backend/modules/order/constants/order.constants";
import type { OrderStatusTransitionPayload } from "@apps/backend/modules/order/types/order-lifecycle.types";
import {
  isPaymentExpiredCancelSource,
  isReservationExpiredCancelSource,
  isReservationRequestedOnCreate,
  isAdminStatusUpdate,
  isSellerStatusUpdate,
  isSellerSuspended,
  isUserAction,
} from "@apps/backend/modules/notification/utils/user-order-notification-transition.util";

export type UserOrderNotificationCopy = { title: string; body: string };

/** 사장님이 예약을 확인하며 더한 추가 금액(기획 F-26) */
export type UserOrderExtraPrice = {
  totalPrice: number;
  extraPrice: number;
  extraPriceReason: string | null;
};

/** "추가 금액 8,000원(꽃 추가)을 더해 78,000원이에요. " — 더하지 않았으면 빈 글 */
function extraPriceSentence(order?: UserOrderExtraPrice): string {
  if (!order || order.extraPrice <= 0) return "";
  const won = (n: number) => `${n.toLocaleString("ko-KR")}원`;
  const reason = order.extraPriceReason ? `(${order.extraPriceReason})` : "";
  return `추가 금액 ${won(order.extraPrice)}${reason}을 더해 ${won(order.totalPrice)}이에요. `;
}

/**
 * 구매자(USER) 주문 알림 문구. 손님 화면과 같은 낱말(가게·예약)로 쓴다(2026-12-31). 심사받은 알림톡 문구는 따로다.
 *
 * **서비스 주문 흐름(코드 기준 요약)**
 * 1. 예약신청 → `RESERVATION_REQUESTED`(예약신청): 가게 확인 대기
 * 2. 가게가 확인 → `PAYMENT_PENDING`(입금대기): 계좌 안내, 픽업 일정에 따라 정해진 마감까지 입금(`order-automation`)
 * 3. 사용자가 앱에서 입금 완료 처리 → `PAYMENT_COMPLETED`: 본인 액션이라 알림 생략(null)
 * 4. 가게가 → `CONFIRMED`(예약확정): 입금대기·입금완료 어느 쪽에서든 전환 가능
 * 5. 픽업 24시간 전 → 픽업 안내(알림톡·푸시). 주문~픽업이 24시간 미만이면 생략
 * 6. 픽업 일시 도래 → 자동으로 `PICKUP_PENDING`(픽업대기). 구매자 알림은 5번에서 이미 발송
 * 7. 가게가 → `PICKUP_COMPLETED`(픽업완료)
 *
 * 취소·환불·노쇼는 아래 분기에서 처리합니다.
 */
export function buildUserOrderNotificationCopy(
  payload: Pick<OrderStatusTransitionPayload, "fromStatus" | "toStatus" | "source">,
  order?: UserOrderExtraPrice,
): UserOrderNotificationCopy | null {
  const { toStatus } = payload;

  if (isReservationRequestedOnCreate(payload)) {
    return {
      title: "예약 신청이 접수되었어요",
      body: "가게에 예약 신청을 보냈어요. 가게가 확인하면 다음 안내를 알려드릴게요. 진행 상황은 마이페이지 내 예약에서도 볼 수 있어요.",
    };
  }

  if (toStatus === OrderStatus.PAYMENT_PENDING) {
    return {
      title: "이제 입금해 주세요",
      body: `가게가 예약을 확인했어요. ${extraPriceSentence(order)}예약 상세에 있는 계좌로 입금해 주세요. 입금까지 남은 시간도 예약 상세에서 볼 수 있어요. 시간이 지나면 예약이 자동으로 취소될 수 있어요.`,
    };
  }

  if (toStatus === OrderStatus.PAYMENT_COMPLETED) {
    return null;
  }

  if (toStatus === OrderStatus.CONFIRMED) {
    return {
      title: "예약이 확정되었어요",
      body: "픽업 날짜와 시간을 한 번 더 확인해 주세요. 픽업 하루 전에는 픽업 안내 알림이 갈 수 있어요.",
    };
  }

  // 픽업대기 자동 전환 시점의 구매자 알림은 픽업 24시간 전 안내로 대체
  if (toStatus === OrderStatus.PICKUP_PENDING) {
    return null;
  }

  if (toStatus === OrderStatus.PICKUP_COMPLETED) {
    return {
      title: "픽업이 완료되었어요",
      body: "이용해 주셔서 감사해요. 예약이 잘 마무리되었어요.",
    };
  }

  if (toStatus === OrderStatus.CANCEL_COMPLETED) {
    // 가게가 픽업 날이 지나도록 확인하지 않은 예약신청(입금 전이라 낼 돈 없음). 알림톡은 승인된 문구가 없어 앱 알림·푸시만
    if (isReservationExpiredCancelSource(payload)) {
      return {
        title: "가게가 확인하지 않아 예약이 취소되었어요",
        body: "픽업 날까지 가게가 예약을 확인하지 않아 자동으로 취소되었어요. 입금 전이라 결제된 금액은 없어요.",
      };
    }
    if (isPaymentExpiredCancelSource(payload)) {
      return {
        title: "입금 시간이 지나 예약이 취소되었어요",
        body: "마감 시간 안에 입금이 확인되지 않았어요. 다시 이용하시려면 상품에서 새로 예약해 주세요.",
      };
    }
    if (isUserAction(payload)) {
      return {
        title: "예약 취소가 완료되었어요",
        body: "요청하신 대로 취소 처리되었어요.",
      };
    }
    if (isSellerStatusUpdate(payload)) {
      return {
        title: "가게에서 예약을 취소했어요",
        body: "가게 사정으로 예약을 진행할 수 없게 되었어요. 자세한 내용은 예약 상세를 확인하거나 가게에 문의해 주세요.",
      };
    }
    // 정지한 가게는 답하지 못해 "가게에 문의"가 아니라 고객센터로 안내한다
    if (isSellerSuspended(payload)) {
      return {
        title: "가게 사정으로 예약이 취소되었어요",
        body: "아직 입금하지 않으셨다면 입금하지 말아 주세요. 이미 입금하셨다면 고객센터로 알려 주세요.",
      };
    }
    return null;
  }

  if (toStatus === OrderStatus.CANCEL_REFUND_PENDING) {
    if (isUserAction(payload)) {
      return {
        title: "취소·환불 요청을 보냈어요",
        body: "가게에서 확인한 뒤 처리해요. 결과는 알림과 예약 상세에서 안내드릴게요.",
      };
    }
    // 사장님이 입금된 예약을 취소한 경우. 환불 계좌가 비어 있어 입력을 묻는다(11-15 운영자, 전에는 묻지 않음)
    if (isSellerStatusUpdate(payload)) {
      return {
        title: "환불받을 계좌를 알려 주세요",
        body: "가게 사정으로 예약이 취소됐어요. 예약 상세에서 계좌를 넣으면 가게가 환불을 보내요.",
      };
    }
    // 관리자가 취소완료 주문을 되돌린 경우. 대개 계좌가 비어 있지만, 마감 뒤 "입금했어요"로 이미 남긴 손님도 있어(P-20)
    // 알림톡 M-08과 같은 말로 묻는다(12-23 검토 — 계좌를 넣은 손님에게도 "입력해 주세요"가 갔고 화면에는 입력 버튼이 없었다)
    if (isAdminStatusUpdate(payload)) {
      return {
        title: "환불 처리가 시작됐어요",
        body: "입금이 확인되어 환불을 진행해요. 환불받으실 계좌를 아직 알려 주지 않으셨다면 예약 상세에서 입력해 주세요.",
      };
    }
    return null;
  }

  if (toStatus === OrderStatus.CANCEL_REFUND_COMPLETED) {
    return {
      title: "환불이 완료되었어요",
      body: "환불 처리 내역은 예약 상세에서 확인할 수 있어요.",
    };
  }

  if (toStatus === OrderStatus.NO_SHOW) {
    return {
      title: "픽업이 확인되지 않았어요",
      body: "예약된 픽업이 이루어지지 않은 것으로 처리되었어요. 사실과 다르면 가게에 연락해 주세요.",
    };
  }

  return null;
}

/** 픽업 24시간 전 구매자 인앱·푸시 문구 */
export function buildPickupReminderNotificationCopy(): UserOrderNotificationCopy {
  return {
    title: "내일 픽업이에요",
    body: "내일은 예약하신 상품을 픽업하는 날이에요. 시간에 맞춰 방문해 주세요.",
  };
}

/** 입금 마감 3시간 전 재입금 안내 구매자 인앱·푸시 문구 */
export function buildPaymentReminderNotificationCopy(): UserOrderNotificationCopy {
  return {
    title: "입금 마감이 얼마 남지 않았어요",
    body: "아직 입금이 확인되지 않았어요. 마감 시간이 지나면 예약이 자동으로 취소되니 서둘러 입금해 주세요.",
  };
}

/**
 * 입금 마감 30분 전 2차(최종) 안내.
 *
 * 1차(3시간 전)보다 급박함을 분명히 하고, **이미 입금했다면 완료 처리를 눌러야 한다**는 점을
 * 명시합니다. 서버는 입금 여부를 알 수 없어, 입금하고도 버튼을 누르지 않으면 자동 취소되기 때문입니다.
 */
export function buildPaymentFinalReminderNotificationCopy(): UserOrderNotificationCopy {
  return {
    title: "입금 마감 30분 전이에요",
    body: "곧 예약이 자동으로 취소돼요. 아직이라면 지금 입금해 주시고, 이미 입금하셨다면 '입금 완료했어요'를 눌러 주세요.",
  };
}
