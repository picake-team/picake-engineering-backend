/**
 * 네이버 데이터랩 검색어 트렌드(NAVER API HUB, 네이버 클라우드).
 * 문서: https://api.ncloud-docs.com/docs/naver-api-hub-search-trend (2026-12-13 확인)
 * 예전 openapi.naver.com의 Client-Id 헤더가 아니라 API HUB 키 두 개를 쓴다. 본문·응답 JSON은 예전 데이터랩과 같다
 */
export const NAVER_SEARCH_TREND_API = {
  URL: "https://naverapihub.apigw.ntruss.com/search-trend/v1/search",
  KEY_ID_HEADER: "X-NCP-APIGW-API-KEY-ID",
  KEY_HEADER: "X-NCP-APIGW-API-KEY",
  /** 한 번에 보낼 수 있는 주제어 묶음 수 */
  MAX_GROUPS_PER_REQUEST: 5,
  /** 묶음 하나의 검색어 수. API 문서는 20개, 이용 안내(guide)는 5개라 적어 작은 쪽을 지킨다 */
  MAX_KEYWORDS_PER_GROUP: 5,
} as const;

/** 서버 환경값 이름. 둘 다 있어야 켜진다(없으면 빈 목록) */
export const SEARCH_TREND_ENV = {
  KEY_ID: "NAVER_API_HUB_KEY_ID",
  KEY: "NAVER_API_HUB_KEY",
} as const;

/**
 * 모든 요청에 같이 넣는 기준 묶음. 데이터랩 값은 요청마다 가장 큰 값을 100으로 다시 매기므로,
 * 같은 날 "케이크" 값으로 나눠(×100) 요청이 달라도 비교할 수 있게 한다
 */
export const SEARCH_TREND_ANCHOR = {
  groupName: "케이크",
  keywords: ["케이크"],
} as const;

export const SEARCH_TREND_TUNING = {
  /** 보여 줄 순위 수 */
  TOP_N: 10,
  /**
   * 최근 7일 평균이 "케이크" 검색의 몇 % 이상이어야 순위에 넣는지.
   * 너무 적게 찾는 말이 조금만 늘어도 1위가 되는 것을 막는다(올리면 큰 말만, 내리면 작은 말도)
   */
  MIN_RECENT_SHARE: 1.0,
  /** 최근·그 전 비교 구간 길이(일) */
  WINDOW_DAYS: 7,
  /** 받아 오는 기간: 어제부터 이만큼 전까지(일). 어제 값이 아직 없을 때와 전날 순위까지 넉넉히 */
  LOOKBACK_DAYS: 21,
  /** 요청 하나에 기준 묶음과 같이 넣는 묶음 수(기준 포함 5개까지) */
  GROUPS_PER_REQUEST: 4,
  /** 요청 사이 쉬는 시간 */
  REQUEST_GAP_MS: 200,
  REQUEST_TIMEOUT_MS: 10_000,
  /**
   * 요청 하나를 몇 번까지 해 볼지. 네이버는 처음 묻는 묶음을 5초쯤 세다 500을 주고 다시 물으면 곧 답한다
   * (2026-12-31 실측: 18번 중 11번이 처음에 실패, 모두 2~4번째에 성공. 한 번이라도 실패하면 순위가 비어 있었다)
   */
  REQUEST_TRIES: 5,
  RETRY_GAP_MS: 1000,
  /** 이만큼 지나거나 한국 날짜가 바뀌면 새로 받는다 */
  REFRESH_AFTER_MS: 6 * 60 * 60 * 1000,
  /** 어제 값이 아직 안 나와 그 전날 기준으로 만들었으면 더 일찍 다시 받는다 */
  REFRESH_AFTER_LAGGING_MS: 60 * 60 * 1000,
  /** 받기에 실패하면 이만큼은 다시 부르지 않는다(지난 목록을 그대로 보여 줌) */
  RETRY_AFTER_FAILURE_MS: 30 * 60 * 1000,
  /** 가진 목록이 없을 때는(서버를 막 켰을 때) 더 일찍 */
  RETRY_AFTER_FAILURE_EMPTY_MS: 10 * 60 * 1000,
  /** 실패 Sentry 알림 간격(같은 원인이 이어질 때 무료 한도를 다 쓰지 않게) */
  FAILURE_NOTICE_INTERVAL_MS: 6 * 60 * 60 * 1000,
} as const;

export const SEARCH_TREND_CHANGE = {
  UP: "up",
  DOWN: "down",
  SAME: "same",
  NEW: "new",
} as const;

export type SearchTrendChange = (typeof SEARCH_TREND_CHANGE)[keyof typeof SEARCH_TREND_CHANGE];
