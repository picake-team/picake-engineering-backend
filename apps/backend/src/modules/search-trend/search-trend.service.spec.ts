import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock(
  "@apps/backend/modules/search-trend/utils/naver-search-trend.util",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@apps/backend/modules/search-trend/utils/naver-search-trend.util")
    >()),
    fetchNaverSearchTrend: vi.fn(),
  }),
);
vi.mock("@apps/backend/common/utils/sentry.util", () => ({
  SentryUtil: { captureException: vi.fn(), captureExceptionThrottled: vi.fn() },
}));
vi.mock("@apps/backend/common/utils/logger.util", () => ({
  LoggerUtil: { log: vi.fn() },
}));

import type { ConfigService } from "@nestjs/config";
import { LoggerUtil } from "@apps/backend/common/utils/logger.util";
import { SentryUtil } from "@apps/backend/common/utils/sentry.util";
import { addDaysToYmd } from "@apps/backend/modules/manual-order/utils/manual-order-date.util";
import { SEARCH_TREND_TUNING } from "@apps/backend/modules/search-trend/constants/search-trend.constants";
import { SEARCH_TREND_KEYWORD_GROUPS } from "@apps/backend/modules/search-trend/constants/search-trend-keywords.constants";
import { SearchTrendService } from "@apps/backend/modules/search-trend/search-trend.service";
import {
  fetchNaverSearchTrend,
  NaverSearchTrendError,
  type NaverSearchTrendRequestBody,
} from "@apps/backend/modules/search-trend/utils/naver-search-trend.util";

const REQUESTS_PER_REFRESH = Math.ceil(
  SEARCH_TREND_KEYWORD_GROUPS.length / SEARCH_TREND_TUNING.GROUPS_PER_REQUEST,
);
/** 한국 2026-12-13 10:00 → 어제 2026-12-12까지 */
const NOW = new Date("2026-12-13T01:00:00.000Z");
const HOUR = 60 * 60 * 1000;

const config = (env: Record<string, string | undefined>) =>
  ({ get: (key: string) => env[key] }) as unknown as ConfigService;

const withKeys = () =>
  new SearchTrendService(config({ NAVER_API_HUB_KEY_ID: "id", NAVER_API_HUB_KEY: "secret" }));

/**
 * 가짜 데이터랩: 기준 "케이크"는 매일 100, 묶음은 끝 7일만 20(그 전 10) → 모두 2배.
 * 묶음 순서대로 조금씩 더 커서(i/100) 앞 묶음이 아래로 간다
 */
function fakeResponse(body: NaverSearchTrendRequestBody) {
  const days: string[] = [];
  for (let d = body.startDate; d <= body.endDate; d = addDaysToYmd(d, 1)) days.push(d);
  const recentFrom = addDaysToYmd(body.endDate, -6);
  return {
    startDate: body.startDate,
    endDate: body.endDate,
    timeUnit: "date",
    results: body.keywordGroups.map((g, i) => ({
      title: g.groupName,
      keywords: g.keywords,
      data: days.map((period) => ({
        period,
        ratio: i === 0 ? 100 : period >= recentFrom ? 20 + i / 100 : 10,
      })),
    })),
  };
}

/** 뒤에서 도는 받기(요청 사이 쉬는 시간 포함)를 끝까지 */
const settle = () => vi.runAllTimersAsync();

describe("SearchTrendService — 요즘 뜨는 검색어", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    vi.mocked(fetchNaverSearchTrend).mockReset();
    vi.mocked(fetchNaverSearchTrend).mockImplementation(async (body) => fakeResponse(body));
    vi.mocked(SentryUtil.captureExceptionThrottled).mockReset();
    vi.mocked(LoggerUtil.log).mockReset();
  });
  afterEach(() => vi.useRealTimers());

  it("키가 없으면 부르지 않고 빈 목록, 켜질 때 한 번만 알린다", async () => {
    const service = new SearchTrendService(config({ NAVER_API_HUB_KEY_ID: "id" }));
    service.onModuleInit();
    expect(service.isConfigured).toBe(false);
    expect(service.getTrends(NOW)).toEqual({ basedOn: null, items: [] });
    expect(service.getTrends(NOW)).toEqual({ basedOn: null, items: [] });
    await service.refresh(NOW);
    await settle();
    expect(fetchNaverSearchTrend).not.toHaveBeenCalled();
    expect(LoggerUtil.log).toHaveBeenCalledTimes(1);
  });

  it("받은 뒤에는 어제 기준 10개, 요청마다 기준 묶음을 맨 앞에 넣고 18번 안쪽으로 부른다", async () => {
    const service = withKeys();
    const done = service.refresh(NOW);
    await settle();
    await done;

    expect(fetchNaverSearchTrend).toHaveBeenCalledTimes(REQUESTS_PER_REFRESH);
    const [body, credentials, timeoutMs] = vi.mocked(fetchNaverSearchTrend).mock.calls[0];
    expect(body).toMatchObject({
      startDate: "2026-11-21",
      endDate: "2026-12-12",
      timeUnit: "date",
    });
    expect(body.keywordGroups[0]).toEqual({ groupName: "케이크", keywords: ["케이크"] });
    expect(credentials).toEqual({ keyId: "id", key: "secret" });
    expect(timeoutMs).toBe(SEARCH_TREND_TUNING.REQUEST_TIMEOUT_MS);

    const result = service.getTrends(NOW);
    expect(result.basedOn).toBe("2026-12-12");
    expect(result.items).toHaveLength(10);
    expect(result.items.map((item) => item.rank)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(result.items.every((item) => item.change === "same")).toBe(true);
  });

  it("켜질 때 뒤에서 받기 시작하고, 받는 중에 또 불러도 한 번만 부른다", async () => {
    const service = withKeys();
    service.onModuleInit();
    expect(service.getTrends(NOW)).toEqual({ basedOn: null, items: [] });
    void service.refresh(NOW);
    service.getTrends(NOW);
    await settle();
    expect(fetchNaverSearchTrend).toHaveBeenCalledTimes(REQUESTS_PER_REFRESH);
    expect(service.getTrends(NOW).items).toHaveLength(10);
  });

  it("6시간이 지나거나 한국 날짜가 바뀌면 새로 받고, 그 전에는 가진 것을 준다", async () => {
    // 한국 12-13 22:00
    const evening = new Date("2026-12-13T13:00:00.000Z");
    const service = withKeys();
    await Promise.all([service.refresh(evening), settle()]);
    vi.mocked(fetchNaverSearchTrend).mockClear();

    service.getTrends(new Date(evening.getTime() + HOUR));
    await settle();
    expect(fetchNaverSearchTrend).not.toHaveBeenCalled();

    // 한국 12-14 00:10 — 2시간 10분 뒤지만 날짜가 바뀜
    const afterMidnight = new Date("2026-12-13T15:10:00.000Z");
    const stale = service.getTrends(afterMidnight);
    expect(stale.basedOn).toBe("2026-12-12");
    await settle();
    expect(fetchNaverSearchTrend).toHaveBeenCalledTimes(REQUESTS_PER_REFRESH);
    expect(service.getTrends(afterMidnight).basedOn).toBe("2026-12-13");

    vi.mocked(fetchNaverSearchTrend).mockClear();
    service.getTrends(new Date(afterMidnight.getTime() + 6 * HOUR));
    await settle();
    expect(fetchNaverSearchTrend).toHaveBeenCalledTimes(REQUESTS_PER_REFRESH);
  });

  it("실패하면 지난 목록을 그대로 두고 Sentry에 알리며, 30분 동안은 다시 부르지 않는다", async () => {
    const service = withKeys();
    await Promise.all([service.refresh(NOW), settle()]);
    const good = service.getTrends(NOW);
    expect(good.items).toHaveLength(10);

    vi.mocked(fetchNaverSearchTrend).mockClear();
    vi.mocked(fetchNaverSearchTrend).mockRejectedValue(
      new NaverSearchTrendError("naver search-trend HTTP 401", 401, "401"),
    );
    const later = new Date(NOW.getTime() + 7 * HOUR);
    expect(service.getTrends(later)).toEqual(good);
    await settle();
    expect(fetchNaverSearchTrend).toHaveBeenCalledTimes(1);
    expect(service.getTrends(later)).toEqual(good);
    expect(SentryUtil.captureExceptionThrottled).toHaveBeenCalledTimes(1);
    expect(vi.mocked(SentryUtil.captureExceptionThrottled).mock.calls[0]).toEqual([
      "search-trend:refresh",
      SEARCH_TREND_TUNING.FAILURE_NOTICE_INTERVAL_MS,
      expect.any(NaverSearchTrendError),
      "warning",
      expect.objectContaining({ module: "search-trend", provider_http_status: "401" }),
      expect.objectContaining({ hasCachedResult: true }),
    ]);

    service.getTrends(new Date(later.getTime() + 10 * 60 * 1000));
    await settle();
    expect(fetchNaverSearchTrend).toHaveBeenCalledTimes(1);

    vi.mocked(fetchNaverSearchTrend).mockImplementation(async (body) => fakeResponse(body));
    service.getTrends(new Date(later.getTime() + 31 * 60 * 1000));
    await settle();
    expect(fetchNaverSearchTrend).toHaveBeenCalledTimes(1 + REQUESTS_PER_REFRESH);
  });

  it("네이버가 잠깐 500을 주면 그 요청만 다시 해 보고 순위를 만든다", async () => {
    const temporary = new NaverSearchTrendError("naver search-trend HTTP 400 500", 400, "500");
    // 첫 요청은 두 번, 셋째 요청은 한 번(연결 끊김) 실패한 뒤 답이 온다
    vi.mocked(fetchNaverSearchTrend)
      .mockRejectedValueOnce(temporary)
      .mockRejectedValueOnce(temporary)
      .mockImplementationOnce(async (body) => fakeResponse(body))
      .mockImplementationOnce(async (body) => fakeResponse(body))
      .mockRejectedValueOnce(new Error("fetch failed"));
    const service = withKeys();
    await Promise.all([service.refresh(NOW), settle()]);
    expect(fetchNaverSearchTrend).toHaveBeenCalledTimes(REQUESTS_PER_REFRESH + 3);
    expect(service.getTrends(NOW).items).toHaveLength(10);
    expect(SentryUtil.captureExceptionThrottled).not.toHaveBeenCalled();
  });

  it("계속 500이면 정한 횟수만 해 보고 멈추며, 가진 목록이 없으면 10분 뒤 다시 받는다", async () => {
    vi.mocked(fetchNaverSearchTrend).mockRejectedValue(
      new NaverSearchTrendError("naver search-trend HTTP 400 500", 400, "500"),
    );
    const service = withKeys();
    await Promise.all([service.refresh(NOW), settle()]);
    expect(fetchNaverSearchTrend).toHaveBeenCalledTimes(SEARCH_TREND_TUNING.REQUEST_TRIES);
    expect(SentryUtil.captureExceptionThrottled).toHaveBeenCalledTimes(1);

    vi.mocked(fetchNaverSearchTrend).mockClear();
    vi.mocked(fetchNaverSearchTrend).mockImplementation(async (body) => fakeResponse(body));
    service.getTrends(new Date(NOW.getTime() + 9 * 60 * 1000));
    await settle();
    expect(fetchNaverSearchTrend).not.toHaveBeenCalled();

    const later = new Date(NOW.getTime() + 11 * 60 * 1000);
    service.getTrends(later);
    await settle();
    expect(service.getTrends(later).items).toHaveLength(10);
  });

  it("답은 왔는데 순위가 비면 지난 목록을 두고 30분 뒤 다시 받는다", async () => {
    const service = withKeys();
    await Promise.all([service.refresh(NOW), settle()]);
    const good = service.getTrends(NOW);
    expect(good.items).toHaveLength(10);

    // 기준 "케이크" 값이 빈 날(데이터랩 지연) — 쓸 수 있는 날이 없어 빈 결과
    vi.mocked(fetchNaverSearchTrend).mockClear();
    vi.mocked(fetchNaverSearchTrend).mockImplementation(async (body) => ({
      ...fakeResponse(body),
      results: body.keywordGroups.map((g) => ({
        title: g.groupName,
        keywords: g.keywords,
        data: [],
      })),
    }));
    const later = new Date(NOW.getTime() + 7 * HOUR);
    service.getTrends(later);
    await settle();
    expect(fetchNaverSearchTrend).toHaveBeenCalledTimes(REQUESTS_PER_REFRESH);
    expect(service.getTrends(later)).toEqual(good);

    service.getTrends(new Date(later.getTime() + 10 * 60 * 1000));
    await settle();
    expect(fetchNaverSearchTrend).toHaveBeenCalledTimes(REQUESTS_PER_REFRESH);

    vi.mocked(fetchNaverSearchTrend).mockImplementation(async (body) => fakeResponse(body));
    service.getTrends(new Date(later.getTime() + 31 * 60 * 1000));
    await settle();
    expect(fetchNaverSearchTrend).toHaveBeenCalledTimes(REQUESTS_PER_REFRESH * 2);
  });

  it("처음 받기가 실패해도 예외 없이 빈 목록", async () => {
    vi.mocked(fetchNaverSearchTrend).mockRejectedValue(new Error("fetch failed"));
    const service = withKeys();
    await expect(Promise.all([service.refresh(NOW), settle()])).resolves.toBeDefined();
    expect(service.getTrends(NOW)).toEqual({ basedOn: null, items: [] });
    expect(vi.mocked(SentryUtil.captureExceptionThrottled).mock.calls[0][3]).toBe("error");
  });
});
