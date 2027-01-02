import { describe, expect, it } from "vitest";

import { OrderStatus } from "@apps/backend/modules/order/constants/order.constants";
import { ORDER_STATUS_TRANSITION_SOURCE } from "@apps/backend/modules/order/types/order-lifecycle.types";

import { buildSellerOrderNotificationCopy } from "./seller-order-notification-copy.util";
import { buildUserOrderNotificationCopy } from "./user-order-notification-copy.util";

describe("buildUserOrderNotificationCopy — 자동 취소", () => {
  it("가게가 확인하지 않은 예약신청 자동 취소는 손님에게 그 이유로 알린다(배치·조회 모두)", () => {
    for (const source of [
      ORDER_STATUS_TRANSITION_SOURCE.AUTOMATION_BATCH,
      ORDER_STATUS_TRANSITION_SOURCE.AUTOMATION_SYNC,
    ]) {
      expect(
        buildUserOrderNotificationCopy({
          fromStatus: OrderStatus.RESERVATION_REQUESTED,
          toStatus: OrderStatus.CANCEL_COMPLETED,
          source,
        })?.title,
      ).toBe("가게가 확인하지 않아 예약이 취소되었어요");
    }
  });

  it("사장님이 정지돼 취소되면 가게가 아니라 고객센터로 안내하고, 사장님에게는 만들지 않는다", () => {
    const payload = {
      fromStatus: OrderStatus.PAYMENT_PENDING,
      toStatus: OrderStatus.CANCEL_COMPLETED,
      source: ORDER_STATUS_TRANSITION_SOURCE.SELLER_SUSPENDED,
    };
    const copy = buildUserOrderNotificationCopy(payload);
    expect(copy?.title).toBe("가게 사정으로 예약이 취소되었어요");
    expect(copy?.body).toContain("고객센터");
    expect(buildSellerOrderNotificationCopy(payload)).toBeNull();
  });

  it("입금대기 만료·손님 취소", () => {
    expect(
      buildUserOrderNotificationCopy({
        fromStatus: OrderStatus.PAYMENT_PENDING,
        toStatus: OrderStatus.CANCEL_COMPLETED,
        source: ORDER_STATUS_TRANSITION_SOURCE.AUTOMATION_BATCH,
      })?.title,
    ).toBe("입금 시간이 지나 예약이 취소되었어요");
    expect(
      buildUserOrderNotificationCopy({
        fromStatus: OrderStatus.RESERVATION_REQUESTED,
        toStatus: OrderStatus.CANCEL_COMPLETED,
        source: ORDER_STATUS_TRANSITION_SOURCE.USER_ACTION,
      })?.title,
    ).toBe("예약 취소가 완료되었어요");
  });
});

describe("buildUserOrderNotificationCopy — 예약 확인(입금 안내)", () => {
  const confirmed = {
    fromStatus: OrderStatus.RESERVATION_REQUESTED,
    toStatus: OrderStatus.PAYMENT_PENDING,
    source: ORDER_STATUS_TRANSITION_SOURCE.SELLER_STATUS_UPDATE,
  };
  const plain =
    "가게가 예약을 확인했어요. 예약 상세에 있는 계좌로 입금해 주세요. 입금까지 남은 시간도 예약 상세에서 볼 수 있어요. 시간이 지나면 예약이 자동으로 취소될 수 있어요.";

  it("추가 금액이 없으면 지금 글 그대로", () => {
    expect(buildUserOrderNotificationCopy(confirmed)?.body).toBe(plain);
    expect(
      buildUserOrderNotificationCopy(confirmed, {
        totalPrice: 70000,
        extraPrice: 0,
        extraPriceReason: null,
      })?.body,
    ).toBe(plain);
  });

  it("더했으면 얼마를 왜 더해 얼마인지 먼저 말한다", () => {
    const copy = buildUserOrderNotificationCopy(confirmed, {
      totalPrice: 78000,
      extraPrice: 8000,
      extraPriceReason: "장미 다섯 송이 추가",
    });
    expect(copy?.title).toBe("이제 입금해 주세요");
    expect(copy?.body).toBe(
      plain.replace(
        "확인했어요. ",
        "확인했어요. 추가 금액 8,000원(장미 다섯 송이 추가)을 더해 78,000원이에요. ",
      ),
    );
  });
});
