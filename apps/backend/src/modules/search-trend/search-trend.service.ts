import { Injectable, OnModuleInit } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { LoggerUtil } from "@apps/backend/common/utils/logger.util";
import { SentryUtil } from "@apps/backend/common/utils/sentry.util";
import { kstClock } from "@apps/backend/common/utils/kst-clock.util";
import {
  SEARCH_TREND_ENV,
  SEARCH_TREND_TUNING,
} from "@apps/backend/modules/search-trend/constants/search-trend.constants";
import { SEARCH_TREND_KEYWORD_GROUPS } from "@apps/backend/modules/search-trend/constants/search-trend-keywords.constants";
import {
  fetchNaverSearchTrend,
  NaverSearchTrendError,
  type NaverApiHubCredentials,
  type NaverSearchTrendRequestBody,
  type NaverSearchTrendResponse,
} from "@apps/backend/modules/search-trend/utils/naver-search-trend.util";
import {
  buildSearchTrendRequestBody,
  buildSearchTrendResult,
  chunkSearchTrendGroups,
  emptySearchTrendResult,
  mergeNormalizedTrends,
  normalizeByAnchor,
  searchTrendDateRange,
  type NormalizedTrend,
  type SearchTrendResult,
} from "@apps/backend/modules/search-trend/utils/search-trend-rank.util";

type CachedSearchTrend = {
  result: SearchTrendResult;
  fetchedAt: number;
  /** 받은 날(한국 날짜). 날짜가 바뀌면 새로 받는다 */
  kstDate: string;
  /** 어제 값이 아직 없어 그 전날 기준으로 만들었는지 */
  lagging: boolean;
};

/**
 * 요즘 뜨는 검색어(네이버 데이터랩 검색어 트렌드).
 *
 * 케이크 검색어 묶음(`SEARCH_TREND_KEYWORD_GROUPS`)의 최근 7일이 그 전 7일보다 얼마나 늘었는지로 10위까지 매긴다.
 * 우리 검색 기록은 섞지 않는다(운영자 결정 2026-12-13). DB 없이 서버 메모리에만 두고,
 * 켜질 때 한 번, 그 뒤로는 손님이 부를 때 6시간이 지났거나 한국 날짜가 바뀌었으면 뒤에서 새로 받는다(응답은 기다리지 않음).
 * 네이버가 잠깐 실패하면 그 요청만 몇 번 더 해 보고, 그래도 안 되면 지난 목록을 그대로 두고 30분 뒤에(가진 목록이 없으면 10분 뒤에) 다시 한다.
 * 키가 없으면 늘 빈 목록.
 */
@Injectable()
export class SearchTrendService implements OnModuleInit {
  private readonly credentials: NaverApiHubCredentials | null;
  private cache: CachedSearchTrend | null = null;
  private refreshing: Promise<void> | null = null;
  private lastFailureAt: number | null = null;

  constructor(configService: ConfigService) {
    const keyId = configService.get<string>(SEARCH_TREND_ENV.KEY_ID)?.trim();
    const key = configService.get<string>(SEARCH_TREND_ENV.KEY)?.trim();
    this.credentials = keyId && key ? { keyId, key } : null;
  }

  get isConfigured(): boolean {
    return this.credentials !== null;
  }

  onModuleInit(): void {
    if (!this.credentials) {
      LoggerUtil.log(
        `요즘 뜨는 검색어: ${SEARCH_TREND_ENV.KEY_ID}·${SEARCH_TREND_ENV.KEY}가 없어 빈 목록을 줍니다.`,
      );
      return;
    }
    void this.refresh();
  }

  /** 지금 가진 목록. 오래됐으면 뒤에서 새로 받기 시작하고 지금 것을 바로 준다 */
  getTrends(now: Date = new Date()): SearchTrendResult {
    if (!this.credentials) return emptySearchTrendResult();
    if (this.shouldRefresh(now)) void this.refresh(now);
    return this.cache?.result ?? emptySearchTrendResult();
  }

  /** 새로 받는다. 이미 받는 중이면 그것을 기다린다. 실패해도 예외를 던지지 않는다 */
  refresh(now: Date = new Date()): Promise<void> {
    if (!this.credentials) return Promise.resolve();
    if (!this.refreshing) {
      this.refreshing = this.load(this.credentials, now).finally(() => {
        this.refreshing = null;
      });
    }
    return this.refreshing;
  }

  private shouldRefresh(now: Date): boolean {
    if (this.refreshing) return false;
    const nowMs = now.getTime();
    const retryAfter = this.cache
      ? SEARCH_TREND_TUNING.RETRY_AFTER_FAILURE_MS
      : SEARCH_TREND_TUNING.RETRY_AFTER_FAILURE_EMPTY_MS;
    if (this.lastFailureAt !== null && nowMs - this.lastFailureAt < retryAfter) {
      return false;
    }
    if (!this.cache) return true;
    const maxAge = this.cache.lagging
      ? SEARCH_TREND_TUNING.REFRESH_AFTER_LAGGING_MS
      : SEARCH_TREND_TUNING.REFRESH_AFTER_MS;
    return nowMs - this.cache.fetchedAt >= maxAge || this.cache.kstDate !== kstClock(now).dateKey;
  }

  private async load(credentials: NaverApiHubCredentials, now: Date): Promise<void> {
    const todayKst = kstClock(now).dateKey;
    const { startDate, endDate } = searchTrendDateRange(todayKst);
    const batches = chunkSearchTrendGroups(
      SEARCH_TREND_KEYWORD_GROUPS,
      SEARCH_TREND_TUNING.GROUPS_PER_REQUEST,
    );
    try {
      const parts: NormalizedTrend[] = [];
      for (const [index, batch] of batches.entries()) {
        if (index > 0) await wait(SEARCH_TREND_TUNING.REQUEST_GAP_MS);
        const response = await fetchWithRetry(
          buildSearchTrendRequestBody(batch, startDate, endDate),
          credentials,
        );
        parts.push(normalizeByAnchor(response));
      }
      const result = buildSearchTrendResult(
        SEARCH_TREND_KEYWORD_GROUPS,
        mergeNormalizedTrends(parts),
        endDate,
      );
      if (result.items.length === 0 && this.cache && this.cache.result.items.length > 0) {
        // 답은 왔는데 순위가 비면(데이터랩 값이 늦거나 빔) 있던 순위를 지우지 않고 실패처럼 30분 뒤 다시(12-23)
        this.lastFailureAt = now.getTime();
        LoggerUtil.log("요즘 뜨는 검색어: 받은 순위가 비어 지난 목록 유지");
        return;
      }
      this.cache = {
        result,
        fetchedAt: now.getTime(),
        kstDate: todayKst,
        lagging: result.basedOn !== endDate,
      };
      this.lastFailureAt = null;
      LoggerUtil.log(
        `요즘 뜨는 검색어: ${result.basedOn ?? "-"} 기준 ${result.items.length}개 (${batches.length}번 부름)`,
      );
    } catch (error) {
      this.lastFailureAt = now.getTime();
      const httpStatus = error instanceof NaverSearchTrendError ? error.httpStatus : undefined;
      const providerError =
        error instanceof NaverSearchTrendError ? error.providerError : undefined;
      LoggerUtil.log(
        `요즘 뜨는 검색어 받기 실패(지난 목록 유지): ${error instanceof Error ? error.message : String(error)}`,
      );
      const tags: Record<string, string> = {
        module: "search-trend",
        operation: "refresh",
        provider: "naver-datalab",
      };
      if (httpStatus != null) tags.provider_http_status = String(httpStatus);
      if (providerError) tags.provider_error = providerError;
      SentryUtil.captureExceptionThrottled(
        "search-trend:refresh",
        SEARCH_TREND_TUNING.FAILURE_NOTICE_INTERVAL_MS,
        error,
        httpStatus != null && httpStatus < 500 ? "warning" : "error",
        tags,
        { startDate, endDate, hasCachedResult: this.cache !== null },
      );
    }
  }
}

/** 네이버가 잠깐 실패한 것만 다시 해 본다. 키·한도(401·403·429)나 모르는 답은 바로 실패로 둔다 */
async function fetchWithRetry(
  body: NaverSearchTrendRequestBody,
  credentials: NaverApiHubCredentials,
): Promise<NaverSearchTrendResponse> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fetchNaverSearchTrend(body, credentials, SEARCH_TREND_TUNING.REQUEST_TIMEOUT_MS);
    } catch (error) {
      if (attempt >= SEARCH_TREND_TUNING.REQUEST_TRIES || !isTemporaryFailure(error)) throw error;
      await wait(SEARCH_TREND_TUNING.RETRY_GAP_MS);
    }
  }
}

/** 연결 실패·시간 초과, HTTP 5xx, 데이터랩이 HTTP 400에 담아 주는 errId "500" */
function isTemporaryFailure(error: unknown): boolean {
  if (!(error instanceof NaverSearchTrendError)) return true;
  return (error.httpStatus ?? 0) >= 500 || error.providerError === "500";
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
