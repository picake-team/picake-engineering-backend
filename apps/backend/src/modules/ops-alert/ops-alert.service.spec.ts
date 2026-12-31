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

  it("인증번호 문자 실패는 문자 글로, 번호는 가리고, 같은 규칙으로 세어 알린다(12-23)", () => {
    const { service, fetchMock, bodies } = setup();
    // 솔라피가 문자 본문을 되돌려 줘도 6자리 인증번호까지 가린다(상태 코드 4자리는 남긴다)
    const error = {
      errorCode: "3014",
      errorMessage: "발신번호 미등록 01012345678 [Picake] 인증번호 482913",
    };
    service.notifyVerificationSmsFailure(error);
    service.notifyVerificationSmsFailure(error);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const first = bodies()[0].embeds[0];
    expect(first.title).toBe("⚠️ 인증번호 문자를 보내지 못했어요");
    expect(JSON.stringify(first)).not.toContain("01012345678");
    const reason = first.fields.find((f) => f.name === "이유")?.value;
    expect(reason).toContain("3014");
    expect(reason).not.toContain("482913");
    expect(first.fields.find((f) => f.name === "템플릿")).toBeUndefined();

    vi.advanceTimersByTime(ALIMTALK_FAILURE_WINDOW_MS);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(bodies()[1].embeds[0].title).toBe("⚠️ 인증번호 문자를 보내지 못했어요");
    expect(bodies()[1].embeds[0].fields.find((f) => f.name === "같은 실패 더")?.value).toBe(
      "1번(10분 안)",
    );
    service.onModuleDestroy();
  });

  it("앱 알림 실패도 같은 규칙으로 알린다", () => {
    const { service, fetchMock, bodies } = setup();
    const error = Object.assign(new Error("Auth error from APNS or Web Push Service"), {
      code: "messaging/third-party-auth-error",
    });
    service.notifyPushFailure(error);
    service.notifyPushFailure(error);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(bodies()[0].embeds[0].title).toBe("⚠️ 앱 알림을 보내지 못했어요");
    expect(bodies()[0].embeds[0].fields[0].value).toContain("Auth error from APNS");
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

describe("OpsAlertService — 인증번호 문자 서버 한도(12-22)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("막는 동안 요청마다 불러도 한 시간에 한 번만 보낸다", () => {
    const { service, fetchMock, bodies } = setup();
    const alert = (at: Date) => ({ lastHour: 60, lastDay: 80, hourlyMax: 60, dailyMax: 300, at });
    const t0 = new Date("2026-12-22T03:00:00.000Z");
    service.notifyPhoneVerificationBudget(alert(t0));
    service.notifyPhoneVerificationBudget(alert(new Date(t0.getTime() + 59 * 60_000)));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const embed = bodies()[0].embeds[0];
    expect(embed.title).toBe("⚠️ 인증번호 문자가 한도에 닿아 잠시 막았어요");
    expect(embed.fields.find((f) => f.name === "1시간")?.value).toBe("60건 (한도 60)");

    service.notifyPhoneVerificationBudget(alert(new Date(t0.getTime() + 61 * 60_000)));
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe("OpsAlertService — 디스코드 보내기(보냈는지 알려 주고, 잠깐 막히면 한 번 더)", () => {
  afterEach(() => vi.unstubAllGlobals());

  const seller = {
    id: "s1",
    method: "KAKAO" as const,
    createdAt: new Date("2026-12-12T03:00:00.000Z"),
  };
  const reply = (status: number, body?: unknown) => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    headers: new Headers(),
  });

  it("보내면 true", async () => {
    const { service, fetchMock } = setup();
    await expect(service.notifyNewSeller(seller)).resolves.toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("잠깐 막히면(429) 디스코드가 알려 준 시간만큼 기다렸다 한 번 더 보낸다", async () => {
    const { service, fetchMock } = setup();
    fetchMock.mockResolvedValueOnce(reply(429, { retry_after: 0.01 }));
    await expect(service.notifyNewSeller(seller)).resolves.toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("디스코드 쪽 오류(5xx)·연결 실패는 한 번 더 보내 보고, 그래도 안 되면 false(던지지 않음)", async () => {
    const { service, fetchMock } = setup();
    service.retryDelayMs = 0;
    fetchMock.mockResolvedValueOnce(reply(502));
    await expect(service.notifyNewSeller(seller)).resolves.toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    fetchMock.mockReset();
    fetchMock.mockRejectedValue(new Error("network down"));
    await expect(service.notifyNewSeller(seller)).resolves.toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("그 밖의 4xx는 다시 보내도 같아 바로 false, 디스코드가 너무 오래 기다리라고 하면(429) 다시 보내지 않는다", async () => {
    const { service, fetchMock } = setup();
    fetchMock.mockResolvedValueOnce(reply(400));
    await expect(service.notifyNewSeller(seller)).resolves.toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fetchMock.mockReset();
    fetchMock.mockResolvedValue(reply(429, { retry_after: 60 }));
    await expect(service.notifyNewSeller(seller)).resolves.toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("웹후크가 없으면 보내지 않고 false", async () => {
    const { service, fetchMock } = setup(null);
    await expect(service.notifyNewSeller(seller)).resolves.toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
