import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ConfigService } from "@nestjs/config";
import {
  ALIMTALK_FAILURE_WINDOW_MS,
  OpsAlertService,
} from "@apps/backend/modules/ops-alert/ops-alert.service";

interface WebhookBody {
  username: string;
  embeds: { title: string; fields: { name: string; value: string }[] }[];
}

function setup(webhook: string | null = "https://discord.test/webhook") {
  const env: Record<string, string | undefined> = {
    DISCORD_WEBHOOK_URL_OPS: webhook ?? undefined,
    NODE_ENV: "production",
    PUBLIC_ADMIN_DOMAIN: "https://admin.test",
  };
  const config = { get: (key: string) => env[key] } as unknown as ConfigService;
  const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 204 });
  vi.stubGlobal("fetch", fetchMock);
  const service = new OpsAlertService(config);
  const bodies = () =>
    fetchMock.mock.calls.map((c) => JSON.parse((c[1] as { body: string }).body) as WebhookBody);
  return { service, fetchMock, bodies };
}

const failure = (templateId = "KA01TP_ORDER") => ({
  purpose: "주문 알림(손님)",
  templateId,
  error: { errorCode: "3104", errorMessage: "카카오톡 미사용자" },
});

describe("OpsAlertService — 알림톡 실패(같은 템플릿 10분에 한 번)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-12T03:00:00.000Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("첫 실패는 바로, 10분 안의 실패는 세었다가 창이 끝날 때 한 번 더(센 수와 함께)", async () => {
    const { service, fetchMock, bodies } = setup();
    service.notifyAlimtalkFailure(failure());
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(bodies()[0].username).toBe("Picake 서버");
    expect(bodies()[0].embeds[0].title).toBe("⚠️ 알림톡을 보내지 못했어요");

    vi.advanceTimersByTime(60_000);
    service.notifyAlimtalkFailure(failure());
    vi.advanceTimersByTime(60_000);
    service.notifyAlimtalkFailure(failure());
    service.notifyAlimtalkFailure(failure("KA01TP_CHAT")); // 다른 템플릿은 따로 바로
    expect(fetchMock).toHaveBeenCalledTimes(2);

    vi.advanceTimersByTime(ALIMTALK_FAILURE_WINDOW_MS);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    const summary = bodies()[2].embeds[0];
    expect(summary.fields.find((f) => f.name === "같은 실패 더")?.value).toBe("2번(10분 안)");
    expect(summary.fields.find((f) => f.name === "템플릿")?.value).toBe("`KA01TP_ORDER`");

    // 더 실패가 없으면 그 뒤로는 보내지 않는다
    vi.advanceTimersByTime(3 * ALIMTALK_FAILURE_WINDOW_MS);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    service.onModuleDestroy();
  });

  it("웹후크가 없으면(로컬·테스트) 아무것도 하지 않는다", () => {
    const { service, fetchMock } = setup(null);
    service.notifyAlimtalkFailure(failure());
    service.notifyAlimtalkFailure(failure());
    vi.advanceTimersByTime(2 * ALIMTALK_FAILURE_WINDOW_MS);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(service.isEnabled).toBe(false);
  });

  it("서버가 꺼지면(모듈 종료) 남은 요약 타이머를 지운다", () => {
    const { service, fetchMock } = setup();
    service.notifyAlimtalkFailure(failure());
    service.notifyAlimtalkFailure(failure());
    service.onModuleDestroy();
    vi.advanceTimersByTime(2 * ALIMTALK_FAILURE_WINDOW_MS);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("디스코드가 실패해도 던지지 않는다", () => {
    const { service, fetchMock } = setup();
    fetchMock.mockRejectedValueOnce(new Error("network down"));
    expect(() => service.notifyAlimtalkFailure(failure())).not.toThrow();
  });
});
