/**
 * 보관 기간과 탈퇴 뒤 남기는 글(손님·판매자 개인정보 처리방침 제4조). 기간을 바꾸면 처리방침(picake-hq legal)도 같이 고친다.
 * 채팅(3년)·문자 인증(하루)은 각 모듈의 정리 작업이 따로 지운다.
 */
export const DATA_RETENTION = {
  /** 계약·대금 결제 기록(전자상거래법 시행령 제6조) */
  ORDER_RECORD_YEARS: 5,
  /** 위치정보 이용사실 확인자료(위치정보 이용약관 제4조) */
  LOCATION_LOG_MONTHS: 6,
  /** 운영자 대신 입력 기록(판매자 약관 "입력 대행") */
  ACT_AS_LOG_YEARS: 1,
  /** 관리자 접속 기록(개인정보의 안전성 확보조치 기준 제8조 ① — 1년 이상, 회원이 5만 명을 넘으면 2년) */
  ADMIN_ACCESS_LOG_YEARS: 1,
  /** 그 가운데 관리자 권한을 주고 거둔 기록(같은 기준 제5조 ③ — 최소 3년) */
  ADMIN_PERMISSION_LOG_YEARS: 3,
  /** 손님·사장님이 연결한 AI가 한 일의 기록(무엇을 언제 했는지만, 기획 I-110) */
  AI_LOG_YEARS: 1,
  /** 하루 한 번(켜질 때도 한 번) */
  INTERVAL_MS: 24 * 60 * 60 * 1000,
} as const;

/** 사장님·관리자 주문 화면에 이름 대신 보이는 글 */
export const WITHDRAWN_CUSTOMER_NAME = "탈퇴한 손님";
/** 사유 칸. 비우지 않고 글을 바꾼다 — 화면이 이 칸이 있는지로 "손님이 취소했다"를 안다 */
export const WITHDRAWN_CUSTOMER_REASON = "탈퇴한 손님이라 사유는 보이지 않아요";

/** 비운 스토어(주문이 없던 스토어는 탈퇴할 때, 주문이 있던 스토어는 보관 기간이 지났을 때) */
export const EMPTIED_STORE_NAME = "탈퇴한 가게";
export const EMPTIED_STORE_BUSINESS_NO = "WITHDRAWN";
