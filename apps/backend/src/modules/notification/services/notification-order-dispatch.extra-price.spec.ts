import { beforeEach, describe, expect, it, vi } from "vitest";
import { mockDeep } from "vitest-mock-extended";

import type { PrismaService } from "@apps/backend/infra/database/prisma.service";
import { OrderStatus } from "@apps/backend/modules/order/constants/order.constants";
import { ORDER_STATUS_TRANSITION_SOURCE } from "@apps/backend/modules/order/types/order-lifecycle.types";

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
        PAYMENT_PENDING: "T_PLAIN",
        PAYMENT_PENDING_EXTRA: "T_EXTRA",
      },
    };
  },
);

import { NotificationOrderDispatchService } from "@apps/backend/modules/notification/services/notification-order-dispatch.service";

/** 사장님이 예약을 확인하며 금액을 더한 예약(기획 F-26)의 손님 알림 */
describe("추가 금액이 있는 입금 안내", () => {
  const prisma = mockDeep<PrismaService>();
  const notifications = {
    createUserWebOrderNotification: vi.fn().mockResolvedValue({ id: "n1" }),
    getOrCreatePreferenceUserWeb: vi.fn().mockResolvedValue({ pushNotificationsEnabled: true }),
  };
  const gateway = { emitUserOrderNotification: vi.fn() };
  const push = { sendOrderPush: vi.fn() };
  const alimtalk = { isTemplateApproved: vi.fn(), sendOrderAlimtalk: vi.fn() };
  const service = new NotificationOrderDispatchService(
    prisma,
    { get: () => "https://picakes.com" } as never,
    notifications as never,
    gateway as never,
    push as never,
    alimtalk as never,
    {} as never,
  );
  const confirm = () =>
    (
      service as unknown as { dispatchUserOrderNotification(payload: unknown): Promise<void> }
    ).dispatchUserOrderNotification({
      orderId: "o1",
      fromStatus: OrderStatus.RESERVATION_REQUESTED,
      toStatus: OrderStatus.PAYMENT_PENDING,
      source: ORDER_STATUS_TRANSITION_SOURCE.SELLER_STATUS_UPDATE,
    });
  const order = {
    consumerId: "c1",
    productId: "p1",
    storeId: "s1",
    orderNumber: "ORD-1",
    storeName: "하루앙금",
    productName: "앙금꽃 케이크",
    totalPrice: 78000,
    extraPrice: 8000,
    extraPriceReason: "꽃 추가",
    pickupDate: new Date("2027-01-10T05:00:00.000Z"),
    pickupRoadAddress: null,
    pickupAddress: null,
    pickupDetailAddress: null,
    pickupLatitude: null,
    pickupLongitude: null,
    paymentPendingDeadlineAt: new Date("2027-01-03T05:00:00.000Z"),
    sellerCancelReason: null,
    sellerCancelRefundPendingReason: null,
    reservationContactName: null,
    reservationPhone: "01012345678",
    consumer: { phone: "01012345678", name: "홍길동" },
    store: { bankName: "KAKAO_BANK", bankAccountNumber: null, accountHolderName: "홍길동" },
  };

  beforeEach(() => vi.clearAllMocks());

  it("카카오 승인을 받았으면 추가 금액 줄이 있는 글로 보낸다", async () => {
    prisma.order.findUnique.mockResolvedValue(order as never);
    alimtalk.isTemplateApproved.mockResolvedValue(true);
    await confirm();
    expect(alimtalk.isTemplateApproved).toHaveBeenCalledWith("T_EXTRA");
    expect(alimtalk.sendOrderAlimtalk).toHaveBeenCalledTimes(1);
    const sent = alimtalk.sendOrderAlimtalk.mock.calls[0][0];
    expect(sent.templateId).toBe("T_EXTRA");
    expect(sent.variables["#{추가금액}"]).toBe("8,000원");
    expect(sent.variables["#{결제금액}"]).toBe("78,000원");
    // 앱 알림과 휴대폰 알림에도 같은 금액과 내용
    const body = push.sendOrderPush.mock.calls[0][0].body;
    expect(body).toContain("추가 금액 8,000원(꽃 추가)을 더해 78,000원이에요.");
    expect(notifications.createUserWebOrderNotification.mock.calls[0][0].body).toBe(body);
    // 승인을 묻는 일이 오래 걸려도 앱 알림은 먼저 간다
    expect(push.sendOrderPush.mock.invocationCallOrder[0]).toBeLessThan(
      alimtalk.isTemplateApproved.mock.invocationCallOrder[0],
    );
  });

  it("승인 전이면 지금 입금 안내로 한 번만 보내고 결제금액은 더한 금액이다", async () => {
    prisma.order.findUnique.mockResolvedValue(order as never);
    alimtalk.isTemplateApproved.mockResolvedValue(false);
    await confirm();
    expect(alimtalk.sendOrderAlimtalk).toHaveBeenCalledTimes(1);
    const sent = alimtalk.sendOrderAlimtalk.mock.calls[0][0];
    expect(sent.templateId).toBe("T_PLAIN");
    expect(sent.variables["#{결제금액}"]).toBe("78,000원");
  });

  it("더하지 않은 예약은 승인을 묻지도 않는다", async () => {
    prisma.order.findUnique.mockResolvedValue({
      ...order,
      totalPrice: 70000,
      extraPrice: 0,
      extraPriceReason: null,
    } as never);
    await confirm();
    expect(alimtalk.isTemplateApproved).not.toHaveBeenCalled();
    expect(alimtalk.sendOrderAlimtalk.mock.calls[0][0].templateId).toBe("T_PLAIN");
  });
});
