import {
  ALIMTALK_REASON_MAX,
  clipReason,
} from "@apps/backend/modules/notification/utils/user-order-alimtalk.util";
import { describe, expect, it, vi } from "vitest";

import {
  ORDER_SELLER_SUSPENDED_CANCEL_REASON,
  OrderStatus,
} from "@apps/backend/modules/order/constants/order.constants";
import { ORDER_STATUS_TRANSITION_SOURCE } from "@apps/backend/modules/order/types/order-lifecycle.types";

// 운영자가 되돌린 경우의 템플릿은 카카오 검수 승인 뒤에 ID가 들어가므로, 테스트에서는 ID가 있다고 두고 확인한다
vi.mock(
  "@apps/backend/modules/notification/constants/user-order-alimtalk.constants",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("@apps/backend/modules/notification/constants/user-order-alimtalk.constants")
      >();
    return {
      ...actual,
      USER_ORDER_ALIMTALK_TEMPLATE_IDS: {
        ...actual.USER_ORDER_ALIMTALK_TEMPLATE_IDS,
        CANCEL_REFUND_PENDING_BY_ADMIN: "TEST_ADMIN_REVERT",
        PICKUP_COMPLETED: "TEST_PICKUP_COMPLETED",
        CONFIRMED: "TEST_CONFIRMED",
      },
    };
  },
);

import { USER_ORDER_ALIMTALK_TEMPLATE_IDS } from "@apps/backend/modules/notification/constants/user-order-alimtalk.constants";
import {
  buildUserOrderAlimtalkPayload,
  type UserOrderAlimtalkOrderInfo,
} from "./user-order-alimtalk.util";

const order: UserOrderAlimtalkOrderInfo = {
  publicUserDomain: "https://picakes.com",
  orderId: "order1",
  orderNumber: "20261111-0001",
  storeName: "달콤케이크",
  consumerName: "홍길동",
  reservationContactName: "홍길동",
  productName: "레터링 케이크",
  totalPrice: 32000,
  pickupDate: new Date("2026-12-15T05:00:00.000Z"),
  pickupRoadAddress: "서울 마포구 양화로 1",
  pickupAddress: null,
  pickupDetailAddress: null,
  pickupLatitude: null,
  pickupLongitude: null,
  paymentPendingDeadlineAt: null,
  storeBankName: null,
  storeBankAccountNumber: null,
  storeAccountHolderName: null,
  sellerCancelReason: null,
  sellerCancelRefundPendingReason: "재료 소진",
};

const toRefundPending = (source: string) =>
  buildUserOrderAlimtalkPayload(
    {
      fromStatus: OrderStatus.CANCEL_COMPLETED,
      toStatus: OrderStatus.CANCEL_REFUND_PENDING,
      source,
    } as never,
    order,
  );

describe("취소환불대기 알림톡", () => {
  it("운영자가 취소완료를 되돌리면(입금 확인) 운영자용 환불 진행 안내를 보낸다", () => {
    const payload = toRefundPending(ORDER_STATUS_TRANSITION_SOURCE.ADMIN_STATUS_UPDATE);
    expect(payload?.templateId).toBe("TEST_ADMIN_REVERT");
    expect(payload?.variables["#{결제금액}"]).toBe("32,000원");
    expect(payload?.variables["#{주문번호}"]).toBe("20261111-0001");
  });

  it("판매자가 바꾸면 지금처럼 판매자 환불 진행 안내(템플릿8)", () => {
    const payload = toRefundPending(ORDER_STATUS_TRANSITION_SOURCE.SELLER_STATUS_UPDATE);
    expect(payload?.templateId).toBe(
      USER_ORDER_ALIMTALK_TEMPLATE_IDS.CANCEL_REFUND_PENDING_BY_SELLER,
    );
    expect(payload?.variables["#{취소사유}"]).toBe("재료 소진");
  });

  it("손님이 직접 환불을 요청하면 보내지 않는다(본인이 한 일)", () => {
    expect(toRefundPending(ORDER_STATUS_TRANSITION_SOURCE.USER_ACTION)).toBeNull();
  });
});

describe("사장님 정지로 취소된 예약 알림톡", () => {
  it("가게 취소와 같은 템플릿에 입금하지 말라는 까닭을 넣어 보낸다", () => {
    const payload = buildUserOrderAlimtalkPayload(
      {
        fromStatus: OrderStatus.PAYMENT_PENDING,
        toStatus: OrderStatus.CANCEL_COMPLETED,
        source: ORDER_STATUS_TRANSITION_SOURCE.SELLER_SUSPENDED,
      } as never,
      { ...order, sellerCancelReason: ORDER_SELLER_SUSPENDED_CANCEL_REASON },
    );
    expect(payload?.templateId).toBe(USER_ORDER_ALIMTALK_TEMPLATE_IDS.CANCEL_COMPLETED_BY_SELLER);
    // 잘리지 않고 그대로 들어간다(#{취소사유} 300자)
    expect(payload?.variables["#{취소사유}"]).toBe(ORDER_SELLER_SUSPENDED_CANCEL_REASON);
  });
});

describe("픽업 완료 알림톡(M-05 후기 유도)", () => {
  const toPickupCompleted = (info: UserOrderAlimtalkOrderInfo) =>
    buildUserOrderAlimtalkPayload(
      {
        fromStatus: OrderStatus.PICKUP_PENDING,
        toStatus: OrderStatus.PICKUP_COMPLETED,
        source: ORDER_STATUS_TRANSITION_SOURCE.SELLER_STATUS_UPDATE,
      } as never,
      info,
    );

  it("상품 예약은 보낸다", () => {
    const payload = toPickupCompleted({ ...order, productId: "product-1" });
    expect(payload?.templateId).toBe("TEST_PICKUP_COMPLETED");
  });

  it("견적으로 만든 예약(상품 없음)은 후기를 받지 않아 보내지 않는다", () => {
    expect(toPickupCompleted({ ...order, productId: null })).toBeNull();
  });
});

describe("예약 확정 알림톡(M-03, 12-22 검토)", () => {
  // order의 픽업은 2026-12-15 14:00(한국)
  const toConfirmed = (now: Date) =>
    buildUserOrderAlimtalkPayload(
      {
        fromStatus: OrderStatus.PAYMENT_COMPLETED,
        toStatus: OrderStatus.CONFIRMED,
        source: ORDER_STATUS_TRANSITION_SOURCE.SELLER_STATUS_UPDATE,
      } as never,
      order,
      now,
    );

  it("픽업 전에 확정하면 보낸다", () => {
    expect(toConfirmed(new Date("2026-12-14T05:00:00.000Z"))?.templateId).toBe("TEST_CONFIRMED");
  });

  it("픽업이 지난 뒤 확정하면 보내지 않는다(손님이 이미 받아 감 — '픽업 전날 안내'가 뒤늦게 가던 것)", () => {
    expect(toConfirmed(new Date("2026-12-16T05:00:00.000Z"))).toBeNull();
  });
});

describe("예약신청 자동 취소 알림톡", () => {
  it("승인된 템플릿이 없어 보내지 않는다(입금대기 만료 템플릿으로 잘못 가지 않게)", () => {
    expect(
      buildUserOrderAlimtalkPayload(
        {
          fromStatus: OrderStatus.RESERVATION_REQUESTED,
          toStatus: OrderStatus.CANCEL_COMPLETED,
          source: ORDER_STATUS_TRANSITION_SOURCE.AUTOMATION_BATCH,
        },
        order,
      ),
    ).toBeNull();
  });
});

describe("clipReason — 알림톡 취소 사유 길이(11-16 검토)", () => {
  it("300자를 넘으면 잘라 …을 붙이고, 짧으면 그대로", () => {
    expect(clipReason("재료가 떨어졌어요")).toBe("재료가 떨어졌어요");
    expect(clipReason(null)).toBe("");
    const long = clipReason("가".repeat(2000));
    expect(long.length).toBe(ALIMTALK_REASON_MAX);
    expect(long.endsWith("…")).toBe(true);
  });

  it("자르는 자리에 이모지가 걸려도 반쪽 글자를 남기지 않는다(12-23)", () => {
    const cut = clipReason(`${"가".repeat(ALIMTALK_REASON_MAX - 2)}😀 죄송해요`);
    expect(cut).toBe(`${"가".repeat(ALIMTALK_REASON_MAX - 2)}…`);
  });
});
