import {
  cake,
  SEARCH_TREND_KEYWORD_GROUPS,
  type SearchTrendKeywordGroup,
} from "@apps/backend/modules/search-trend/constants/search-trend-keywords.constants";

const SEOLLAL = "설날 떡케이크";
const CHUSEOK = "추석 떡케이크";

/**
 * "곧 많이 찾을 케이크"(사장님 통계 "유행" 탭, 기획 I-119)가 보는 말.
 * 손님 화면의 "요즘 뜨는 검색어" 후보에, 그때가 지나면 찾지 않는 철 따라 찾는 말을 더한다(손님 순위는 그대로).
 */
export const UPCOMING_TREND_KEYWORD_GROUPS: readonly SearchTrendKeywordGroup[] = [
  ...SEARCH_TREND_KEYWORD_GROUPS,
  cake("입학"),
  cake("벚꽃"),
  cake("어린이날"),
  cake("성년의날", "성년의 날 케이크"),
  {
    label: SEOLLAL,
    query: "설날 케이크",
    keywords: ["설날 떡케이크", "설날떡케이크", "설날 케이크", "설날케이크", "설 케이크"],
  },
  {
    label: CHUSEOK,
    query: "추석 케이크",
    keywords: ["추석 떡케이크", "추석떡케이크", "추석 케이크", "추석케이크"],
  },
];

/**
 * 해마다 날짜가 바뀌는 명절에 맞춰 찾는 말과 그 명절 날짜. 작년 같은 날짜가 아니라 명절까지 남은 날이 같은 날과 견준다.
 * 한국천문연구원 달력 기준(사장님 웹 cake-days.util과 같은 날짜). 2031년부터는 여기에 더한다 — 없으면 그 말만 빠진다
 */
export const UPCOMING_TREND_HOLIDAYS: Readonly<Record<string, readonly string[]>> = {
  [SEOLLAL]: ["2026-02-17", "2027-02-07", "2028-01-27", "2029-02-13", "2030-02-03"],
  [CHUSEOK]: ["2026-09-25", "2027-09-15", "2028-10-03", "2029-09-22", "2030-09-12"],
};

export const UPCOMING_TREND_TUNING = {
  /** 보여 줄 수 */
  TOP_N: 5,
  /** 몇 주 뒤까지 알리는지(다음 주부터). 사진을 찍어 상품을 올릴 시간이 있게 */
  WEEKS_AHEAD: 10,
  /** 그 뒤로 더 보는 주. 여기서 더 많이 찾으면 아직 꼭대기가 아니라, 가까워지면 그때 알린다 */
  WEEKS_BEYOND: 3,
  /**
   * 꼭대기 주에 하루 평균이 보통 날 "케이크" 검색의 몇 % 이상이어야 하는지(거의 안 찾는 말을 뺀다).
   * 많이 느는 말부터 고르므로 요즘 뜨는 검색어(1%)보다 낮춰, 입학처럼 작지만 때가 뚜렷한 말도 남긴다
   */
  MIN_PEAK_SHARE: 0.3,
  /** 꼭대기 주에 이번 주보다 몇 배 이상 찾아야 하는지(늘 비슷하게 찾는 말을 뺀다) */
  MIN_RISE: 1.5,
  /** 명절이 해마다 움직이는 만큼(11일 앞 ~ 19일 뒤) 앞뒤로 넉넉히 받는 날 */
  RANGE_PADDING_DAYS: 21,
  /** 받을 때가 됐는지 보는 간격. 켜진 뒤 첫 번도 이만큼 뒤라 요즘 뜨는 검색어와 겹쳐 부르지 않는다 */
  CHECK_INTERVAL_MS: 2 * 60 * 1000,
  /** 이만큼 지나거나 한국 날짜가 바뀌면 새로 받는다 */
  REFRESH_AFTER_MS: 12 * 60 * 60 * 1000,
  /** 받기에 실패하면 이만큼은 다시 부르지 않는다 */
  RETRY_AFTER_FAILURE_MS: 30 * 60 * 1000,
  /** 네이버 결과는 하루 넘게 두지 않는다. 계속 실패하면 비운다 */
  MAX_AGE_MS: 24 * 60 * 60 * 1000,
} as const;
