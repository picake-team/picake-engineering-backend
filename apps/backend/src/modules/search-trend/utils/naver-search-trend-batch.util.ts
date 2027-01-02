import type { ConfigService } from "@nestjs/config";
import { LoggerUtil } from "@apps/backend/common/utils/logger.util";
import { SentryUtil } from "@apps/backend/common/utils/sentry.util";
import {
  SEARCH_TREND_ENV,
  SEARCH_TREND_TUNING,
} from "@apps/backend/modules/search-trend/constants/search-trend.constants";
import type { SearchTrendKeywordGroup } from "@apps/backend/modules/search-trend/constants/search-trend-keywords.constants";
import {
  fetchNaverSearchTrend,
  NaverSearchTrendError,
  type NaverApiHubCredentials,
  type NaverSearchTrendRequestBody,
  type NaverSearchTrendResponse,
} from "@apps/backend/modules/search-trend/utils/naver-search-trend.util";
import {
  buildSearchTrendRequestBody,
  chunkSearchTrendGroups,
} from "@apps/backend/modules/search-trend/utils/search-trend-rank.util";

/**
 * 네이버 데이터랩에 묶음 여러 개를 나눠 묻는 일(요즘 뜨는 검색어·곧 많이 찾을 케이크가 같이 쓴다).
 */

/** 서버 환경값의 API HUB 키 둘. 하나라도 없으면 null */
export function readNaverApiHubCredentials(
  configService: ConfigService,
): NaverApiHubCredentials | null {
  const keyId = configService.get<string>(SEARCH_TREND_ENV.KEY_ID)?.trim();
  const key = configService.get<string>(SEARCH_TREND_ENV.KEY)?.trim();
  return keyId && key ? { keyId, key } : null;
}

/**
 * 묶음을 나눠 차례로 부른다(요청마다 기준 "케이크"가 함께 들어간다).
 * 네이버가 잠깐 실패하면 그 요청만 몇 번 더 해 보고, 그래도 안 되면 그 오류를 던진다
 */
export async function fetchSearchTrendBatches(
  groups: readonly SearchTrendKeywordGroup[],
  { startDate, endDate }: { startDate: string; endDate: string },
  credentials: NaverApiHubCredentials,
): Promise<NaverSearchTrendResponse[]> {
  const responses: NaverSearchTrendResponse[] = [];
  for (const batch of chunkSearchTrendGroups(groups, SEARCH_TREND_TUNING.GROUPS_PER_REQUEST)) {
    if (responses.length > 0) await wait(SEARCH_TREND_TUNING.REQUEST_GAP_MS);
    responses.push(
      await fetchWithRetry(buildSearchTrendRequestBody(batch, startDate, endDate), credentials),
    );
  }
  return responses;
}

/** 받기 실패를 기록한다. Sentry에는 같은 일(operation)을 간격을 두고 한 번씩만 */
export function reportSearchTrendFailure(
  { title, operation }: { title: string; operation: string },
  error: unknown,
  extra: Record<string, unknown>,
): void {
  LoggerUtil.log(
    `${title} 받기 실패(지난 목록 유지): ${error instanceof Error ? error.message : String(error)}`,
  );
  const { httpStatus, providerError } =
    error instanceof NaverSearchTrendError
      ? error
      : { httpStatus: undefined, providerError: undefined };
  const tags: Record<string, string> = {
    module: "search-trend",
    operation,
    provider: "naver-datalab",
  };
  if (httpStatus != null) tags.provider_http_status = String(httpStatus);
  if (providerError) tags.provider_error = providerError;
  SentryUtil.captureExceptionThrottled(
    `search-trend:${operation}`,
    SEARCH_TREND_TUNING.FAILURE_NOTICE_INTERVAL_MS,
    error,
    httpStatus != null && httpStatus < 500 ? "warning" : "error",
    tags,
    extra,
  );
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
