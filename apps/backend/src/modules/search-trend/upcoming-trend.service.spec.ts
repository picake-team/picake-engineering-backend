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
vi.mock("@apps/backend/common/utils/logger.util", () => ({ LoggerUtil: { log: vi.fn() } }));

import type { ConfigService } from "@nestjs/config";
import { SentryUtil } from "@apps/backend/common/utils/sentry.util";
import { SEARCH_TREND_TUNING } from "@apps/backend/modules/search-trend/constants/search-trend.constants";
import {
  UPCOMING_TREND_KEYWORD_GROUPS,
  UPCOMING_TREND_TUNING,
} from "@apps/backend/modules/search-trend/constants/upcoming-trend.constants";
import { UpcomingTrendService } from "@apps/backend/modules/search-trend/upcoming-trend.service";
import {
  fetchNaverSearchTrend,
  NaverSearchTrendError,
  type NaverSearchTrendRequestBody,
} from "@apps/backend/modules/search-trend/utils/naver-search-trend.util";
import { shiftYmd } from "@apps/backend/modules/statistics/common/utils/statistics-datetime.util";

const REQUESTS = Math.ceil(
  UPCOMING_TREND_KEYWORD_GROUPS.length / SEARCH_TREND_TUNING.GROUPS_PER_REQUEST,
);
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
/** 한국 2027-01-02 10:00 */
const NOW = new Date("2027-01-02T01:00:00.000Z");

const withKeys = (env: Record<string, string> = { KEY_ID: "id", KEY: "secret" }) =>
  new UpcomingTrendService({
    get: (key: string) => env[key.replace("NAVER_API_HUB_", "")],
  } as unknown as ConfigService);

/** 가짜 데이터랩: 발렌타인만 작년 2월 10~14일에 튀고 나머지는 늘 같다 */
async function fakeResponse(body: NaverSearchTrendRequestBody) {
  const days: string[] = [];
  for (let day = body.startDate; day <= body.endDate; day = shiftYmd(day, 1)) days.push(day);
  return {
    results: body.keywordGroups.map(({ groupName }) => ({
      title: groupName,
      data: days.map((period) => ({
        period,
        ratio:
          groupName === "케이크"
            ? 50
            : groupName === "발렌타인 케이크" && period >= "2026-02-10" && period <= "2026-02-14"
              ? 20
              : 1,
      })),
    })),
  };
}
const VALENTINE = [
  { label: "발렌타인 케이크", query: "발렌타인 케이크", peakWeekStart: "2027-02-08" },
];

describe("UpcomingTrendService — 곧 많이 찾을 케이크", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    vi.mocked(fetchNaverSearchTrend).mockReset().mockImplementation(fakeResponse);
    vi.mocked(SentryUtil.captureExceptionThrottled).mockReset();
  });
  afterEach(() => vi.useRealTimers());

  const refreshAt = async (service: UpcomingTrendService, after: number) => {
    vi.mocked(fetchNaverSearchTrend).mockClear();
    const done = service.refreshIfDue(new Date(NOW.getTime() + after));
    await vi.advanceTimersByTimeAsync(MINUTE);
    await done;
    return vi.mocked(fetchNaverSearchTrend).mock.calls.length;
  };
  const itemsAt = (service: UpcomingTrendService, after: number) =>
    service.getItems(new Date(NOW.getTime() + after));

  it("키가 하나라도 없으면 부르지 않고 늘 빈 목록", async () => {
    const service = withKeys({ KEY_ID: "id" });
    service.onModuleInit();
    await vi.advanceTimersByTimeAsync(HOUR);
    expect(await refreshAt(service, 0)).toBe(0);
    expect(itemsAt(service, 0)).toEqual([]);
  });

  it("켜지고 2분 뒤에 스스로 받고, 끄면 멈춘다", async () => {
    const service = withKeys();
    service.onModuleInit();
    await vi.advanceTimersByTimeAsync(UPCOMING_TREND_TUNING.CHECK_INTERVAL_MS - 1);
    expect(fetchNaverSearchTrend).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(fetchNaverSearchTrend).toHaveBeenCalledTimes(REQUESTS);
    expect(vi.mocked(fetchNaverSearchTrend).mock.calls[0][0]).toMatchObject({
      startDate: "2025-12-07",
      endDate: "2026-04-25",
      timeUnit: "date",
    });
    expect(service.getItems()).toEqual(VALENTINE);
    await vi.advanceTimersByTimeAsync(HOUR);
    expect(fetchNaverSearchTrend).toHaveBeenCalledTimes(REQUESTS);

    service.onModuleDestroy();
    await vi.advanceTimersByTimeAsync(24 * HOUR);
    expect(fetchNaverSearchTrend).toHaveBeenCalledTimes(REQUESTS);
  });

  it("12시간이 지나거나 한국 날짜가 바뀌면 새로 받는다", async () => {
    const service = withKeys();
    expect(await refreshAt(service, 0)).toBe(REQUESTS);
    expect(await refreshAt(service, 11 * HOUR)).toBe(0);
    expect(await refreshAt(service, 12 * HOUR)).toBe(REQUESTS);
    // 두 시간 뒤지만 한국 1월 3일 0시
    expect(await refreshAt(service, 14 * HOUR)).toBe(REQUESTS);
  });

  it("실패하면 30분 쉬고 다시 하며, 지난 목록은 하루까지만 보인다", async () => {
    const service = withKeys();
    await refreshAt(service, 0);
    vi.mocked(fetchNaverSearchTrend).mockRejectedValue(
      new NaverSearchTrendError("naver search-trend HTTP 429", 429, "429"),
    );
    expect(await refreshAt(service, 12 * HOUR)).toBe(1);
    expect(await refreshAt(service, 12 * HOUR + 29 * MINUTE)).toBe(0);
    expect(await refreshAt(service, 12 * HOUR + 30 * MINUTE)).toBe(1);
    expect(vi.mocked(SentryUtil.captureExceptionThrottled).mock.calls[0]).toEqual([
      "search-trend:upcoming",
      SEARCH_TREND_TUNING.FAILURE_NOTICE_INTERVAL_MS,
      expect.any(NaverSearchTrendError),
      "warning",
      expect.objectContaining({ operation: "upcoming", provider_http_status: "429" }),
      expect.objectContaining({ hasCachedResult: true }),
    ]);

    expect(itemsAt(service, 24 * HOUR - 1)).toEqual(VALENTINE);
    expect(itemsAt(service, 24 * HOUR)).toEqual([]);
  });
});
