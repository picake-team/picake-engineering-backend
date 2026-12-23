import type { ErrorEvent } from "@sentry/nestjs";
import * as Sentry from "@sentry/nestjs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SentryUtil } from "./sentry.util";

vi.mock("@sentry/nestjs", () => ({
  captureException: vi.fn(),
  captureMessage: vi.fn(),
  flush: vi.fn(async () => true),
}));

describe("SentryUtil.scrubText", () => {
  it("이메일은 앞뒤 일부만 남기고 가린다", () => {
    expect(SentryUtil.scrubText("duplicate: someone@example.com")).toBe(
      "duplicate: so***ne@example.com",
    );
  });

  it("휴대폰 번호는 하이픈이 있든 없든 가운데를 가린다", () => {
    expect(SentryUtil.scrubText('phone: "01012345678"')).toBe('phone: "010-****-5678"');
    expect(SentryUtil.scrubText("tel 010-1234-5678 end")).toBe("tel 010-****-5678 end");
  });

  it("Bearer 토큰을 가린다", () => {
    expect(SentryUtil.scrubText("Authorization: Bearer abc.def-ghi")).toBe(
      "Authorization: Bearer ****",
    );
  });

  it("주문번호·날짜 같은 다른 숫자는 그대로 둔다", () => {
    const text = "order 20261109-0001 failed at 2026-11-09";
    expect(SentryUtil.scrubText(text)).toBe(text);
  });
});

describe("SentryUtil.scrubEvent", () => {
  it("예외 메시지·메시지·extra·breadcrumb의 개인정보를 가린다", () => {
    const event = {
      message: "user someone@example.com",
      exception: { values: [{ type: "Error", value: "Invalid input phone: 01012345678" }] },
      extra: {
        phone: "01099998888",
        nested: { note: "contact me@example.com" },
        count: 3,
      },
      breadcrumbs: [{ message: "Bearer secret-token" }],
    } as unknown as ErrorEvent;

    const scrubbed = SentryUtil.scrubEvent(event);

    expect(scrubbed.message).toBe("user so***ne@example.com");
    expect(scrubbed.exception?.values?.[0]?.value).toBe("Invalid input phone: 010-****-5678");
    expect(scrubbed.extra).toEqual({
      phone: "010-****-8888",
      nested: { note: "contact m***@example.com" },
      count: 3,
    });
    expect(scrubbed.breadcrumbs?.[0]?.message).toBe("Bearer ****");
  });

  it("요청 본문은 빼고, 주소의 캘린더 구독 비밀 값·번호는 가린다(SDK가 본문을 붙임, 11-17)", () => {
    const event = {
      request: {
        method: "POST",
        url: "https://api.picakes.com/v1/seller/calendar-feeds/AbC_12-xyzAbC_12-xyzAbC_12-xyz12.ics",
        query_string: "phone=01012345678",
        data: '{"text":"손님 010-1234-5678 국민 000000-00-000000"}',
      },
    } as unknown as ErrorEvent;

    const scrubbed = SentryUtil.scrubEvent(event);

    expect(scrubbed.request?.data).toBeUndefined();
    expect(scrubbed.request?.url).toBe("https://api.picakes.com/v1/seller/calendar-feeds/****.ics");
    expect(scrubbed.request?.query_string).toBe("phone=010-****-5678");
  });

  it("머리글은 살피는 데 쓰는 것만 남긴다 — 로그인 토큰·관리자 키·쿠키는 보내지 않는다(12-23)", () => {
    const event = {
      transaction: "GET /v1/consumer/quote-links/AbC_d-123456789012",
      request: {
        url: "https://api.picakes.com/v1/consumer/quote-links/AbC_d-123456789012?latitude=37.545&longitude=127.056",
        query_string: "latitude=37.545&longitude=127.056&page=1",
        cookies: { a: "쿠키" },
        headers: {
          Authorization: "Bearer aaa.bbb.ccc",
          "x-admin-api-key": "관리자키",
          "x-forwarded-for": "203.0.113.7",
          cookie: "a=쿠키",
          "user-agent": "Mozilla/5.0",
          referer: "https://picakes.com/q/AbC_d-123456789012",
        },
      },
    } as unknown as ErrorEvent;

    const scrubbed = SentryUtil.scrubEvent(event);

    expect(scrubbed.request).toEqual({
      url: "https://api.picakes.com/v1/consumer/quote-links/****?latitude=****&longitude=****",
      query_string: "latitude=****&longitude=****&page=1",
      headers: { "user-agent": "Mozilla/5.0", referer: "https://picakes.com/q/****" },
    });
    expect(scrubbed.transaction).toBe("GET /v1/consumer/quote-links/****");
  });

  it("바깥 요청 기록에서 ? 뒤(공공데이터 키 등)를 빼고, 화면 기록의 번호도 가린다(12-23)", () => {
    const event = {
      breadcrumbs: [
        {
          category: "http",
          data: {
            url: "https://api.odcloud.kr/api/nts-businessman/v1/validate",
            "http.method": "POST",
            "http.query": "?serviceKey=비밀키",
            status_code: 500,
          },
        },
        { category: "console", data: { arguments: ["손님 010-1234-5678"], logger: "console" } },
        {
          category: "http",
          data: { url: "https://discord.com/api/webhooks/123456/aB-c_열쇠", "http.method": "POST" },
        },
      ],
    } as unknown as ErrorEvent;

    const scrubbed = SentryUtil.scrubEvent(event);

    expect(scrubbed.breadcrumbs?.[0]?.data).toEqual({
      url: "https://api.odcloud.kr/api/nts-businessman/v1/validate",
      "http.method": "POST",
      status_code: 500,
    });
    expect(scrubbed.breadcrumbs?.[1]?.data).toEqual({
      arguments: ["손님 010-****-5678"],
      logger: "console",
    });
    expect(scrubbed.breadcrumbs?.[2]?.data?.url).toBe(
      "https://discord.com/api/webhooks/123456/****",
    );
  });
});

describe("SentryUtil.captureExceptionThrottled", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-09T00:00:00Z"));
    vi.mocked(Sentry.captureException).mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("같은 key는 간격 안에 한 번만 보내고, 간격이 지나면 다시 보낸다", () => {
    const error = new Error("db down");

    expect(SentryUtil.captureExceptionThrottled("k1", 60_000, error, "error")).toBe(true);
    vi.setSystemTime(new Date("2026-11-09T00:00:30Z"));
    expect(SentryUtil.captureExceptionThrottled("k1", 60_000, error, "error")).toBe(false);
    vi.setSystemTime(new Date("2026-11-09T00:01:00Z"));
    expect(SentryUtil.captureExceptionThrottled("k1", 60_000, error, "error")).toBe(true);

    expect(Sentry.captureException).toHaveBeenCalledTimes(2);
  });

  it("key가 다르면 따로 센다", () => {
    const error = new Error("boom");
    expect(SentryUtil.captureExceptionThrottled("k2", 60_000, error, "error")).toBe(true);
    expect(SentryUtil.captureExceptionThrottled("k3", 60_000, error, "error")).toBe(true);
    expect(Sentry.captureException).toHaveBeenCalledTimes(2);
  });
});

describe("SentryUtil.flush", () => {
  it("보내지 못한 이벤트를 기다린다", async () => {
    await SentryUtil.flush(1000);
    expect(Sentry.flush).toHaveBeenCalledWith(1000);
  });
});
