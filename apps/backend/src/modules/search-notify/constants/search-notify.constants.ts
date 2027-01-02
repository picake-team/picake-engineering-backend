/**
 * IndexNow — 새로 생기거나 바뀌거나 내려간 주소를 검색엔진에 알리는 공개 규칙(기획 I-116).
 * 문서: https://www.indexnow.org/documentation (2027-01-02 확인)
 * 계정은 없고, 사이트 맨 위의 `<열쇠>.txt`(손님 웹 상용 배포가 만든다)로 우리가 보낸 것인지 확인한다.
 * 네이버에 보내면 참여하는 다른 검색엔진(빙 등)에도 전해진다. 구글은 참여하지 않는다
 */
export const INDEXNOW = {
  URL: "https://searchadvisor.naver.com/indexnow",
  TIMEOUT_MS: 10_000,
} as const;

/** 서버 환경값 이름. 상용에만 둔다(없으면 꺼짐). 열쇠는 우리와 검색엔진만 알아야 해서 코드·기록에 남기지 않는다 */
export const INDEXNOW_KEY_ENV = "INDEXNOW_KEY";

export const SEARCH_NOTIFY = {
  INTERVAL_MS: 10 * 60 * 1000,
  /** 서버가 켜진 첫 번에는 이 시간 안에 생긴 것을 새 것으로 본다(배포하는 사이에 올라온 것을 놓치지 않게) */
  NEW_ON_BOOT_MS: 60 * 60 * 1000,
  /** 이만큼 이어서 실패하면 Sentry로 한 번 알린다 */
  FAILURES_TO_ALERT: 3,
} as const;
