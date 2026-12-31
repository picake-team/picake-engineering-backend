import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ConfigService } from "@nestjs/config";

import { SentryUtil } from "@apps/backend/common/utils/sentry.util";
import type { OpsAlertService } from "@apps/backend/modules/ops-alert/ops-alert.service";

const send = vi.fn();
vi.mock("firebase-admin", () => ({
  apps: [{ name: "[DEFAULT]" }],
  messaging: () => ({ sendEachForMulticast: send }),
}));

import { FcmService } from "./fcm.service";

describe("FcmService 보내기 실패", () => {
  const notifyPushFailure = vi.fn();
  const config = { get: () => "값" } as unknown as ConfigService;
  const service = new FcmService(config, { notifyPushFailure } as unknown as OpsAlertService);
  service.onModuleInit();
  const push = () => service.sendToTokens({ tokens: ["a", "b"], title: "제목", body: "글" });
  const failed = (code: string) => ({ success: false, error: { code, message: code } });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(SentryUtil, "captureExceptionThrottled").mockReturnValue(true);
  });

  it("앱을 지운 휴대폰은 토큰만 돌려주고 알리지 않는다", async () => {
    send.mockResolvedValue({
      successCount: 1,
      failureCount: 1,
      responses: [{ success: true }, failed("messaging/registration-token-not-registered")],
    });
    expect(await push()).toEqual({ invalidTokens: ["b"], successCount: 1 });
    expect(notifyPushFailure).not.toHaveBeenCalled();
  });

  it("키가 틀리거나 장애면 운영에 알리고, 휴대폰 토큰은 지우지 않는다", async () => {
    const wrongKey = failed("messaging/third-party-auth-error");
    send.mockResolvedValue({ successCount: 0, failureCount: 2, responses: [wrongKey, wrongKey] });
    expect(await push()).toEqual({ invalidTokens: [], successCount: 0 });
    expect(notifyPushFailure).toHaveBeenCalledWith(wrongKey.error);

    vi.clearAllMocks();
    send.mockRejectedValue(new Error("network down"));
    expect(await push()).toEqual({ invalidTokens: [], successCount: 0 });
    expect(notifyPushFailure).toHaveBeenCalledTimes(1);
  });
});
