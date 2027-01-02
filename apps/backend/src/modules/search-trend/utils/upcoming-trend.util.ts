import { SEARCH_TREND_ANCHOR } from "@apps/backend/modules/search-trend/constants/search-trend.constants";
import type { SearchTrendKeywordGroup } from "@apps/backend/modules/search-trend/constants/search-trend-keywords.constants";
import {
  UPCOMING_TREND_HOLIDAYS,
  UPCOMING_TREND_TUNING,
} from "@apps/backend/modules/search-trend/constants/upcoming-trend.constants";
import type { NaverSearchTrendResponse } from "@apps/backend/modules/search-trend/utils/naver-search-trend.util";
import {
  countYmdDays,
  mondayOfYmd,
  shiftYmd,
} from "@apps/backend/modules/statistics/common/utils/statistics-datetime.util";

export type UpcomingTrendItem = {
  label: string;
  /** 우리 상품에서 찾을 말 */
  query: string;
  /** 가장 많이 찾을 주의 월요일(YYYY-MM-DD) */
  peakWeekStart: string;
};

/** 말(label)마다 날짜별 검색량. 보통 날 "케이크" 검색의 몇 %인지 */
export type SearchTrendShares = Map<string, Map<string, number>>;

/** 작년 같은 날짜(2월 29일은 28일) */
function sameDayLastYear(ymd: string): string {
  const monthDay = ymd.slice(5);
  return `${Number(ymd.slice(0, 4)) - 1}-${monthDay === "02-29" ? "02-28" : monthDay}`;
}

/** 보는 주들의 월요일: 이번 주부터 WEEKS_AHEAD + WEEKS_BEYOND주 뒤까지 */
function weekStarts(todayKst: string): string[] {
  const { WEEKS_AHEAD, WEEKS_BEYOND } = UPCOMING_TREND_TUNING;
  return Array.from({ length: 1 + WEEKS_AHEAD + WEEKS_BEYOND }, (_, week) =>
    shiftYmd(mondayOfYmd(todayKst), week * 7),
  );
}

/** 네이버에 물을 작년 기간: 보는 주들의 작년 날짜에 앞뒤로 넉넉히 */
export function upcomingTrendDateRange(todayKst: string): { startDate: string; endDate: string } {
  const { RANGE_PADDING_DAYS } = UPCOMING_TREND_TUNING;
  const weeks = weekStarts(todayKst);
  return {
    startDate: shiftYmd(sameDayLastYear(weeks[0]), -RANGE_PADDING_DAYS),
    endDate: shiftYmd(sameDayLastYear(shiftYmd(weeks[weeks.length - 1], 6)), RANGE_PADDING_DAYS),
  };
}

/**
 * 한 요청의 값을 그 기간 "케이크" 검색의 가운데 값으로 나눠(×100) 요청끼리 비교할 수 있게 한다.
 * 요즘 뜨는 검색어처럼 그날의 "케이크"로 나누지 않는 것은, 크리스마스처럼 케이크를 모두 많이 찾는 때가 묻히지 않게 하려는 것
 */
export function sharesOfUsualDay(response: NaverSearchTrendResponse): SearchTrendShares {
  const anchorName = SEARCH_TREND_ANCHOR.groupName;
  const anchor = response.results.find((result) => result.title === anchorName);
  const ratios = (anchor?.data ?? [])
    .map((point) => point.ratio)
    .filter((ratio) => ratio > 0)
    .sort((a, b) => a - b);
  if (ratios.length === 0) {
    throw new Error(`search-trend: anchor group "${anchorName}" has no data in response`);
  }
  const usual = ratios[Math.floor(ratios.length / 2)];
  return new Map(
    response.results
      .filter((result) => result !== anchor)
      .map((result) => [
        result.title,
        new Map(result.data.map((point) => [point.period, (point.ratio / usual) * 100])),
      ]),
  );
}

/** 올해 날짜를 작년에서 견줄 날짜로 바꾸는 방법. 명절에 맞춰 찾는 말인데 명절 날짜를 모르면 null */
function lastYearDayOf(label: string, firstDay: string): ((day: string) => string) | null {
  const holidays = UPCOMING_TREND_HOLIDAYS[label];
  if (!holidays) return sameDayLastYear;
  const next = holidays.findIndex((holiday) => holiday >= firstDay);
  if (next < 1) return null;
  const daysBetween = countYmdDays(holidays[next - 1], holidays[next]) - 1;
  return (day) => shiftYmd(day, -daysBetween);
}

/**
 * 곧 많이 찾을 말: 작년 이맘때부터의 검색에서 다음 주 ~ 열 주 뒤에 꼭대기가 오는 말.
 * 이번 주보다 많이 느는 것(하루 평균이 얼마나 더 느는지)부터 다섯을 고르고, 꼭대기가 먼저 오는 순으로 보인다
 */
export function buildUpcomingTrends(
  groups: readonly SearchTrendKeywordGroup[],
  shares: SearchTrendShares,
  todayKst: string,
): UpcomingTrendItem[] {
  const { TOP_N, WEEKS_AHEAD, MIN_PEAK_SHARE, MIN_RISE } = UPCOMING_TREND_TUNING;
  const weeks = weekStarts(todayKst);
  return groups
    .flatMap((group) => {
      const values = shares.get(group.label);
      const lastYearDay = lastYearDayOf(group.label, weeks[0]);
      if (!values || !lastYearDay) return [];
      // 값이 없는 날은 거의 찾지 않은 날이라 0
      const weekly = weeks.map(
        (monday) =>
          Array.from(
            { length: 7 },
            (_, i) => values.get(lastYearDay(shiftYmd(monday, i))) ?? 0,
          ).reduce((sum, value) => sum + value, 0) / 7,
      );
      const peak = Math.max(...weekly);
      const week = weekly.indexOf(peak);
      const thisWeek = weekly[0];
      if (week < 1 || week > WEEKS_AHEAD || peak < MIN_PEAK_SHARE || peak < thisWeek * MIN_RISE) {
        return [];
      }
      return [{ group, week, gain: peak - thisWeek }];
    })
    .sort((a, b) => b.gain - a.gain)
    .slice(0, TOP_N)
    .sort((a, b) => a.week - b.week || b.gain - a.gain)
    .map(({ group, week }) => ({
      label: group.label,
      query: group.query,
      peakWeekStart: weeks[week],
    }));
}
