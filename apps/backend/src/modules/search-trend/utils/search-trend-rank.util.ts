import { addDaysToYmd } from "@apps/backend/modules/manual-order/utils/manual-order-date.util";
import {
  SEARCH_TREND_ANCHOR,
  SEARCH_TREND_CHANGE,
  SEARCH_TREND_TUNING,
  type SearchTrendChange,
} from "@apps/backend/modules/search-trend/constants/search-trend.constants";
import type { SearchTrendKeywordGroup } from "@apps/backend/modules/search-trend/constants/search-trend-keywords.constants";
import type {
  NaverSearchTrendRequestBody,
  NaverSearchTrendResponse,
} from "@apps/backend/modules/search-trend/utils/naver-search-trend.util";

/**
 * 기준("케이크")으로 나눈 날별 값.
 * - validDays: 기준 값이 0보다 큰 날(기준이 0이거나 없는 날은 계산에서 뺀다)
 * - series: 묶음 이름(label) → 날 → 그날 "케이크" 대비 %(값이 없는 날은 0으로 본다)
 */
export type NormalizedTrend = {
  validDays: Set<string>;
  series: Map<string, Map<string, number>>;
};

export type SearchTrendItem = {
  rank: number;
  label: string;
  query: string;
  change: SearchTrendChange;
};

export type SearchTrendResult = {
  basedOn: string | null;
  items: SearchTrendItem[];
};

/** 키가 없거나 아직 받지 못했을 때 */
export function emptySearchTrendResult(): SearchTrendResult {
  return { basedOn: null, items: [] };
}

export type SearchTrendRankOptions = {
  minRecentShare: number;
  limit: number;
  windowDays: number;
};

const DEFAULT_RANK_OPTIONS: SearchTrendRankOptions = {
  minRecentShare: SEARCH_TREND_TUNING.MIN_RECENT_SHARE,
  limit: SEARCH_TREND_TUNING.TOP_N,
  windowDays: SEARCH_TREND_TUNING.WINDOW_DAYS,
};

/** 받아 올 기간: 끝은 한국 날짜로 어제, 시작은 그보다 LOOKBACK_DAYS 전 */
export function searchTrendDateRange(
  todayKst: string,
  lookbackDays: number = SEARCH_TREND_TUNING.LOOKBACK_DAYS,
): { startDate: string; endDate: string } {
  const endDate = addDaysToYmd(todayKst, -1);
  return { startDate: addDaysToYmd(endDate, -lookbackDays), endDate };
}

/** 묶음을 요청마다 perRequest개씩 나눈다(요청마다 기준 묶음이 하나 더 붙는다) */
export function chunkSearchTrendGroups<T>(groups: readonly T[], perRequest: number): T[][] {
  const batches: T[][] = [];
  for (let i = 0; i < groups.length; i += perRequest) {
    batches.push(groups.slice(i, i + perRequest));
  }
  return batches;
}

/** 요청 본문: 맨 앞에 기준 "케이크", 이어서 묶음들(묶음 이름 = label) */
export function buildSearchTrendRequestBody(
  batch: readonly SearchTrendKeywordGroup[],
  startDate: string,
  endDate: string,
): NaverSearchTrendRequestBody {
  return {
    startDate,
    endDate,
    timeUnit: "date",
    keywordGroups: [
      { groupName: SEARCH_TREND_ANCHOR.groupName, keywords: [...SEARCH_TREND_ANCHOR.keywords] },
      ...batch.map((group) => ({ groupName: group.label, keywords: [...group.keywords] })),
    ],
  };
}

/**
 * 한 요청의 응답을 같은 요청 안 기준 값으로 나눠(×100) 요청끼리 비교할 수 있게 한다.
 * 데이터랩은 요청마다 가장 큰 값을 100으로 매기므로 원래 값은 요청이 다르면 비교할 수 없다
 */
export function normalizeByAnchor(
  response: NaverSearchTrendResponse,
  anchorGroupName: string = SEARCH_TREND_ANCHOR.groupName,
): NormalizedTrend {
  const anchor = response.results.find((result) => result.title === anchorGroupName);
  if (!anchor) {
    throw new Error(`search-trend: anchor group "${anchorGroupName}" missing in response`);
  }

  const anchorByDay = new Map<string, number>();
  for (const point of anchor.data) {
    if (typeof point.ratio === "number" && point.ratio > 0) {
      anchorByDay.set(point.period, point.ratio);
    }
  }

  const series = new Map<string, Map<string, number>>();
  for (const result of response.results) {
    if (result === anchor) continue;
    const values = new Map<string, number>();
    for (const point of result.data) {
      const base = anchorByDay.get(point.period);
      if (!base || typeof point.ratio !== "number" || point.ratio <= 0) continue;
      values.set(point.period, (point.ratio / base) * 100);
    }
    series.set(result.title, values);
  }

  return { validDays: new Set(anchorByDay.keys()), series };
}

/** 여러 요청 결과를 합친다. 기준이 있는 날은 모든 요청에 있던 날만 쓴다 */
export function mergeNormalizedTrends(parts: readonly NormalizedTrend[]): NormalizedTrend {
  if (parts.length === 0) return { validDays: new Set(), series: new Map() };
  const [first, ...rest] = parts;
  const validDays = new Set(
    [...first.validDays].filter((day) => rest.every((part) => part.validDays.has(day))),
  );
  const series = new Map<string, Map<string, number>>();
  for (const part of parts) {
    for (const [label, values] of part.series) series.set(label, values);
  }
  return { validDays, series };
}

/** to를 끝으로 days일 평균. 기준이 없는 날은 빼고, 묶음 값이 없는 날은 0 */
export function windowMean(
  values: ReadonlyMap<string, number> | undefined,
  validDays: ReadonlySet<string>,
  to: string,
  days: number,
): number {
  let sum = 0;
  let count = 0;
  for (let offset = 0; offset < days; offset++) {
    const day = addDaysToYmd(to, -offset);
    if (!validDays.has(day)) continue;
    sum += values?.get(day) ?? 0;
    count++;
  }
  return count === 0 ? 0 : sum / count;
}

export type RankedSearchTrend = {
  label: string;
  query: string;
  /** day를 끝으로 7일 평균("케이크" 대비 %) */
  recent: number;
  /** 그 전 7일 평균 */
  previous: number;
  /** recent / previous */
  rise: number;
};

/**
 * day 기준 순위: 최근 7일 평균이 그 전 7일보다 얼마나 늘었는지(rise) 큰 순.
 * 최근 평균이 minRecentShare 이상이고 그 전 평균이 0보다 큰 묶음만. 같으면 최근 평균이 큰 순, 그다음 이름 순
 */
export function rankSearchTrends(
  groups: readonly SearchTrendKeywordGroup[],
  normalized: NormalizedTrend,
  day: string,
  options: SearchTrendRankOptions = DEFAULT_RANK_OPTIONS,
): RankedSearchTrend[] {
  const { windowDays } = options;
  const previousTo = addDaysToYmd(day, -windowDays);
  const ranked: RankedSearchTrend[] = [];
  for (const group of groups) {
    const values = normalized.series.get(group.label);
    const recent = windowMean(values, normalized.validDays, day, windowDays);
    const previous = windowMean(values, normalized.validDays, previousTo, windowDays);
    if (recent < options.minRecentShare || previous <= 0) continue;
    ranked.push({
      label: group.label,
      query: group.query,
      recent,
      previous,
      rise: recent / previous,
    });
  }
  ranked.sort(
    (a, b) => b.rise - a.rise || b.recent - a.recent || a.label.localeCompare(b.label, "ko"),
  );
  return ranked.slice(0, options.limit);
}

/** 기준 값이 있는 가장 최근 날(endDate까지). 어제 값이 아직 안 나왔으면 그 전날 */
export function latestValidDay(validDays: ReadonlySet<string>, endDate: string): string | null {
  let latest: string | null = null;
  for (const day of validDays) {
    if (day <= endDate && (latest === null || day > latest)) latest = day;
  }
  return latest;
}

/**
 * 오늘 보여 줄 순위와 전날 순위 대비 변화.
 * 전날 순위(구간을 하루씩 앞으로)의 10위 안에 없으면 new, 있으면 순위가 올랐는지(up)·내렸는지(down)·같은지(same)
 */
export function buildSearchTrendResult(
  groups: readonly SearchTrendKeywordGroup[],
  normalized: NormalizedTrend,
  endDate: string,
  options: SearchTrendRankOptions = DEFAULT_RANK_OPTIONS,
): SearchTrendResult {
  const basedOn = latestValidDay(normalized.validDays, endDate);
  if (!basedOn) return emptySearchTrendResult();

  const current = rankSearchTrends(groups, normalized, basedOn, options);
  const previousRanks = new Map(
    rankSearchTrends(groups, normalized, addDaysToYmd(basedOn, -1), options).map((trend, index) => [
      trend.label,
      index + 1,
    ]),
  );

  return {
    basedOn,
    items: current.map((trend, index) => {
      const rank = index + 1;
      const previousRank = previousRanks.get(trend.label);
      const change: SearchTrendChange =
        previousRank === undefined
          ? SEARCH_TREND_CHANGE.NEW
          : previousRank > rank
            ? SEARCH_TREND_CHANGE.UP
            : previousRank < rank
              ? SEARCH_TREND_CHANGE.DOWN
              : SEARCH_TREND_CHANGE.SAME;
      return { rank, label: trend.label, query: trend.query, change };
    }),
  };
}
