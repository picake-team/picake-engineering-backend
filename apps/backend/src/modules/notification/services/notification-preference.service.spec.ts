import { beforeEach, describe, expect, it } from "vitest";
import { mockDeep, mockReset } from "vitest-mock-extended";

import { PrismaService } from "@apps/backend/infra/database/prisma.service";
import { NotificationService } from "./notification.service";

const row = {
  orderNotificationsEnabled: true,
  orderNotificationSoundEnabled: true,
  morningSummaryEnabled: true,
  chatNotificationsEnabled: true,
  chatQuietNight: false,
  weeklySummaryEnabled: true,
};

/** 사장님 알림 설정: 바꾼 칸만 쓴다(두 기기에서 거의 같이 바꿔도 서로 되돌리지 않게, 12-23) */
describe("NotificationService.updatePreferenceSellerWeb", () => {
  const prisma = mockDeep<PrismaService>();
  let service: NotificationService;

  beforeEach(() => {
    mockReset(prisma);
    prisma.store.findFirst.mockResolvedValue({ id: "store-1" } as never);
    prisma.userNotificationPreference.upsert.mockResolvedValue(row as never);
    prisma.userNotificationPreference.update.mockResolvedValue({
      ...row,
      chatQuietNight: true,
    } as never);
    service = new NotificationService(prisma);
  });

  it("넘긴 칸 하나만 저장하고 다른 칸은 건드리지 않는다", async () => {
    const result = await service.updatePreferenceSellerWeb("seller-1", "store-1", {
      chatQuietNight: true,
    });

    expect(prisma.userNotificationPreference.update).toHaveBeenCalledTimes(1);
    const { data } = prisma.userNotificationPreference.update.mock.calls[0][0];
    expect(data).toEqual({ chatQuietNight: true });
    expect(result.chatQuietNight).toBe(true);
  });
});
