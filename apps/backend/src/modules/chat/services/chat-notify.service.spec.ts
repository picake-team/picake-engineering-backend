import { beforeEach, describe, expect, it, vi } from "vitest";
import { mockDeep } from "vitest-mock-extended";

import type { PrismaService } from "@apps/backend/infra/database/prisma.service";
import { ChatNotifyService } from "@apps/backend/modules/chat/services/chat-notify.service";
import type { ConsumerFcmPushService } from "@apps/backend/modules/fcm/services/consumer-fcm-push.service";
import type { SellerFcmPushService } from "@apps/backend/modules/fcm/services/seller-fcm-push.service";
import type { NotificationGateway } from "@apps/backend/modules/notification/gateways/notification.gateway";

describe("ChatNotifyService.afterMessage — 손님 휴대폰 알림", () => {
  const prisma = mockDeep<PrismaService>();
  const gateway = { emitChatUpdated: vi.fn() };
  const consumerPush = { sendToConsumer: vi.fn().mockResolvedValue(undefined) };
  const service = new ChatNotifyService(
    prisma,
    gateway as unknown as NotificationGateway,
    consumerPush as unknown as ConsumerFcmPushService,
    { sendToSeller: vi.fn() } as unknown as SellerFcmPushService,
  );
  const send = (pref: { orderPushEnabled: boolean; chatPushEnabled: boolean } | null) => {
    prisma.consumerNotificationPreference.findUnique.mockResolvedValue(pref as never);
    return service.afterMessage({ threadId: "t1", from: "SHOP", preview: "네 가능해요" });
  };

  beforeEach(() => {
    vi.clearAllMocks();
    prisma.chatThread.findUnique.mockResolvedValue({
      id: "t1",
      consumerId: "c1",
      consumerMuted: false,
      shopMuted: false,
      consumerSeenAt: null,
      shopSeenAt: null,
      consumer: { nickname: "손님" },
      shop: { name: "가게", storeId: "s1", store: { sellerId: "seller1", name: "가게" } },
    } as never);
  });

  it("알림 설정에서 '푸시 알림'을 끄면 채팅 휴대폰 알림도 보내지 않는다(손님 화면의 스위치는 하나, 12-23 검토)", async () => {
    await send({ orderPushEnabled: false, chatPushEnabled: true });
    expect(consumerPush.sendToConsumer).not.toHaveBeenCalled();
    // 켜 둔 화면에는 새 글 신호가 간다
    expect(gateway.emitChatUpdated).toHaveBeenCalledWith("c1", expect.anything());
  });

  it("켜져 있거나 아직 정한 적이 없으면 보낸다", async () => {
    await send({ orderPushEnabled: true, chatPushEnabled: true });
    await send(null);
    expect(consumerPush.sendToConsumer).toHaveBeenCalledTimes(2);
  });
});
