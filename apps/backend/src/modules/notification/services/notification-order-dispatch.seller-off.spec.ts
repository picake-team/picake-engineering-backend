import { beforeEach, describe, expect, it, vi } from "vitest";
import { mockDeep } from "vitest-mock-extended";

import type { PrismaService } from "@apps/backend/infra/database/prisma.service";
import { OrderStatus } from "@apps/backend/modules/order/constants/order.constants";
import { NotificationOrderDispatchService } from "@apps/backend/modules/notification/services/notification-order-dispatch.service";

/** 사장님이 "주문 알림 받기"를 꺼도 켜 둔 주문 목록·홈 숫자는 새 예약에 바뀌어야 한다(12-23 검토) */
describe("주문 알림을 끈 사장님", () => {
  const prisma = mockDeep<PrismaService>();
  const notifications = {
    getOrCreatePreferenceSellerWeb: vi.fn(),
    createSellerWebOrderNotification: vi.fn().mockResolvedValue({ id: "n1" }),
  };
  const gateway = { emitSellerNotification: vi.fn(), emitSellerOrdersChanged: vi.fn() };
  const sellerPush = { sendOrderPush: vi.fn() };
  const service = new NotificationOrderDispatchService(
    prisma,
    { get: vi.fn() } as never,
    notifications as never,
    gateway as never,
    {} as never,
    {} as never,
    sellerPush as never,
  );
  const newOrder = () =>
    (
      service as unknown as {
        dispatchSellerOrderNotification(payload: unknown): Promise<void>;
      }
    ).dispatchSellerOrderNotification({
      orderId: "o1",
      fromStatus: null,
      toStatus: OrderStatus.RESERVATION_REQUESTED,
      source: "ORDER_CREATE",
    });

  beforeEach(() => {
    vi.clearAllMocks();
    prisma.order.findUnique.mockResolvedValue({
      storeId: "s1",
      productName: "케이크",
      totalQuantity: 1,
      pickupDate: new Date("2026-12-30T05:00:00.000Z"),
      store: { sellerId: "seller1", name: "가게", businessNo: "1234567890" },
    } as never);
    prisma.store.count.mockResolvedValue(1);
  });

  it("끄면 알림·휴대폰 알림은 없이 새로 고침 신호만 보낸다", async () => {
    notifications.getOrCreatePreferenceSellerWeb.mockResolvedValue({
      orderNotificationsEnabled: false,
    });
    await newOrder();
    expect(gateway.emitSellerOrdersChanged).toHaveBeenCalledWith("seller1", {
      storeId: "s1",
      orderId: "o1",
    });
    expect(gateway.emitSellerNotification).not.toHaveBeenCalled();
    expect(sellerPush.sendOrderPush).not.toHaveBeenCalled();
  });

  it("켜져 있으면 지금처럼 알림과 휴대폰 알림이 간다", async () => {
    notifications.getOrCreatePreferenceSellerWeb.mockResolvedValue({
      orderNotificationsEnabled: true,
    });
    await newOrder();
    expect(gateway.emitSellerNotification).toHaveBeenCalledTimes(1);
    expect(sellerPush.sendOrderPush).toHaveBeenCalledTimes(1);
    expect(gateway.emitSellerOrdersChanged).not.toHaveBeenCalled();
  });
});
