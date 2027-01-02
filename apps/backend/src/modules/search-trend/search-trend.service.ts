import { Injectable, OnModuleInit } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { LoggerUtil } from "@apps/backend/common/utils/logger.util";
import { kstClock } from "@apps/backend/common/utils/kst-clock.util";
import {
  SEARCH_TREND_ENV,
  SEARCH_TREND_TUNING,
} from "@apps/backend/modules/search-trend/constants/search-trend.constants";
import { SEARCH_TREND_KEYWORD_GROUPS } from "@apps/backend/modules/search-trend/constants/search-trend-keywords.constants";
import type { NaverApiHubCredentials } from "@apps/backend/modules/search-trend/utils/naver-search-trend.util";
import {
  fetchSearchTrendBatches,
  readNaverApiHubCredentials,
  reportSearchTrendFailure,
} from "@apps/backend/modules/search-trend/utils/naver-search-trend-batch.util";
import {
  buildSearchTrendResult,
  emptySearchTrendResult,
  mergeNormalizedTrends,
  normalizeByAnchor,
  searchTrendDateRange,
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
    this.credentials = readNaverApiHubCredentials(configService);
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
    const range = searchTrendDateRange(todayKst);
    try {
      const responses = await fetchSearchTrendBatches(
        SEARCH_TREND_KEYWORD_GROUPS,
        range,
        credentials,
      );
      const result = buildSearchTrendResult(
        SEARCH_TREND_KEYWORD_GROUPS,
        mergeNormalizedTrends(responses.map((response) => normalizeByAnchor(response))),
        range.endDate,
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
        lagging: result.basedOn !== range.endDate,
      };
      this.lastFailureAt = null;
      LoggerUtil.log(
        `요즘 뜨는 검색어: ${result.basedOn ?? "-"} 기준 ${result.items.length}개 (${responses.length}번 부름)`,
      );
    } catch (error) {
      this.lastFailureAt = now.getTime();
      reportSearchTrendFailure({ title: "요즘 뜨는 검색어", operation: "refresh" }, error, {
        ...range,
        hasCachedResult: this.cache !== null,
      });
    }
  }
}
