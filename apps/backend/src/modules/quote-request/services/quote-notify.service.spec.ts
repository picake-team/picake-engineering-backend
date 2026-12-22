import type { ConfigService } from "@nestjs/config";
import { describe, expect, it, vi } from "vitest";

import type { PrismaService } from "@apps/backend/infra/database/prisma.service";
import type { ConsumerFcmPushService } from "@apps/backend/modules/fcm/services/consumer-fcm-push.service";
import type { NotificationGateway } from "@apps/backend/modules/notification/gateways/notification.gateway";
import type { NotificationService } from "@apps/backend/modules/notification/services/notification.service";
import type { OpsAlertService } from "@apps/backend/modules/ops-alert/ops-alert.service";
import { QuoteNotifyService } from "@apps/backend/modules/quote-request/services/quote-notify.service";
import type { SolapiService } from "@apps/backend/modules/solapi/solapi.service";

describe("QuoteNotifyService — 손님 알림", () => {
  function build() {
    const item = { id: "n1", category: "QUOTE", quoteRequestId: "q1" };
    const emit = vi.fn();
    const push = vi.fn().mockResolvedValue(undefined);
    const prisma = {
      quoteRequest: {
        findUnique: vi.fn().mockResolvedValue({ id: "q1", consumerId: "c1", consumer: {} }),
      },
      consumerNotificationPreference: {
        findUnique: vi.fn().mockResolvedValue({ orderPushEnabled: false }),
      },
    };
    const service = new QuoteNotifyService(
      prisma as unknown as PrismaService,
      { get: () => undefined } as unknown as ConfigService,
      { sendToConsumer: push } as unknown as ConsumerFcmPushService,
      {
        createUserWebQuoteNotification: vi.fn().mockResolvedValue(item),
      } as unknown as NotificationService,
      { emitUserOrderNotification: emit } as unknown as NotificationGateway,
      {} as unknown as SolapiService,
      {} as unknown as OpsAlertService,
    );
    return { service, emit, push, item };
  }

  it("견적이 고쳐지면 켜 둔 화면에 신호를 보낸다(휴대폰 알림을 꺼 둔 손님에게도 화면은 바뀌어야 한다, 12-23 검토)", async () => {
    const { service, emit, push, item } = build();
    await service.quoteArrived({ requestId: "q1", storeName: "가게", total: 50_000, edited: true });
    expect(emit).toHaveBeenCalledWith("c1", item);
    expect(push).not.toHaveBeenCalled();
  });
});
