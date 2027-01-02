import { Injectable, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { LoggerUtil } from "@apps/backend/common/utils/logger.util";
import { kstClock } from "@apps/backend/common/utils/kst-clock.util";
import {
  UPCOMING_TREND_KEYWORD_GROUPS,
  UPCOMING_TREND_TUNING,
} from "@apps/backend/modules/search-trend/constants/upcoming-trend.constants";
import type { NaverApiHubCredentials } from "@apps/backend/modules/search-trend/utils/naver-search-trend.util";
import {
  fetchSearchTrendBatches,
  readNaverApiHubCredentials,
  reportSearchTrendFailure,
} from "@apps/backend/modules/search-trend/utils/naver-search-trend-batch.util";
import {
  buildUpcomingTrends,
  sharesOfUsualDay,
  upcomingTrendDateRange,
  type UpcomingTrendItem,
} from "@apps/backend/modules/search-trend/utils/upcoming-trend.util";

/**
 * 곧 많이 찾을 케이크(사장님 통계 "유행" 탭, 기획 I-119).
 *
 * 네이버 데이터랩에서 작년 이맘때부터의 검색을 받아, 다음 주 ~ 열 주 뒤에 가장 많이 찾을 말을 고른다.
 * DB 없이 서버 메모리에만 두고 하루에 두 번 새로 받는다. 사장님이 며칠에 한 번 열어도 비어 있지 않게 부를 때가 아니라
 * 시간마다 스스로 받는다. 실패하면 지난 목록을 두되 하루가 넘으면 비운다. 키가 없으면 늘 빈 목록.
 */
@Injectable()
export class UpcomingTrendService implements OnModuleInit, OnModuleDestroy {
  private readonly credentials: NaverApiHubCredentials | null;
  private cache: { items: UpcomingTrendItem[]; fetchedAt: number; kstDate: string } | null = null;
  private refreshing = false;
  private lastFailureAt: number | null = null;
  private timer?: ReturnType<typeof setInterval>;

  constructor(configService: ConfigService) {
    this.credentials = readNaverApiHubCredentials(configService);
  }

  onModuleInit(): void {
    // 키가 없다는 안내는 SearchTrendService가 남긴다
    if (!this.credentials) return;
    this.timer = setInterval(
      () => void this.refreshIfDue(),
      UPCOMING_TREND_TUNING.CHECK_INTERVAL_MS,
    );
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  getItems(now: Date = new Date()): UpcomingTrendItem[] {
    const { cache } = this;
    if (!cache || now.getTime() - cache.fetchedAt >= UPCOMING_TREND_TUNING.MAX_AGE_MS) return [];
    return cache.items;
  }

  /** 받을 때가 됐으면 새로 받는다. 실패해도 예외를 던지지 않는다 */
  async refreshIfDue(now: Date = new Date()): Promise<void> {
    if (!this.credentials || this.refreshing || !this.isDue(now)) return;
    this.refreshing = true;
    try {
      await this.load(this.credentials, now);
    } finally {
      this.refreshing = false;
    }
  }

  private isDue(now: Date): boolean {
    const nowMs = now.getTime();
    const { REFRESH_AFTER_MS, RETRY_AFTER_FAILURE_MS } = UPCOMING_TREND_TUNING;
    if (this.lastFailureAt !== null && nowMs - this.lastFailureAt < RETRY_AFTER_FAILURE_MS) {
      return false;
    }
    return (
      !this.cache ||
      nowMs - this.cache.fetchedAt >= REFRESH_AFTER_MS ||
      this.cache.kstDate !== kstClock(now).dateKey
    );
  }

  private async load(credentials: NaverApiHubCredentials, now: Date): Promise<void> {
    const kstDate = kstClock(now).dateKey;
    const range = upcomingTrendDateRange(kstDate);
    try {
      const responses = await fetchSearchTrendBatches(
        UPCOMING_TREND_KEYWORD_GROUPS,
        range,
        credentials,
      );
      const shares = new Map(responses.flatMap((response) => [...sharesOfUsualDay(response)]));
      const items = buildUpcomingTrends(UPCOMING_TREND_KEYWORD_GROUPS, shares, kstDate);
      this.cache = { items, fetchedAt: now.getTime(), kstDate };
      this.lastFailureAt = null;
      LoggerUtil.log(`곧 많이 찾을 케이크: ${items.length}개 (${responses.length}번 부름)`);
    } catch (error) {
      this.lastFailureAt = now.getTime();
      reportSearchTrendFailure({ title: "곧 많이 찾을 케이크", operation: "upcoming" }, error, {
        ...range,
        hasCachedResult: this.cache !== null,
      });
    }
  }
}
