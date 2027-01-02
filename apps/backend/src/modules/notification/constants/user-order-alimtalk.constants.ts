/**
 * 카카오 알림톡 템플릿 ID 매핑.
 *
 * ⚠️ 카카오 비즈메시지 센터(또는 SOLAPI 콘솔)에 템플릿을 등록·승인받은 뒤,
 *    발급된 실제 템플릿 ID로 교체해야 합니다. (빈 값이면 해당 상태는 발송되지 않음)
 *
 * 주문 흐름과 템플릿 대응:
 *  1. 예약신청(주문 직후)                → RESERVATION_REQUESTED
 *  2. 입금대기(판매자 예약 확인)          → PAYMENT_PENDING
 *  2-1. 입금대기(예약을 확인하며 금액을 더함) → PAYMENT_PENDING_EXTRA (승인 전이면 2번으로)
 *  3. 예약확정(판매자 확정)               → CONFIRMED
 *  4. 픽업대기 안내(픽업 24시간 전)     → PICKUP_PENDING
 *  5. 픽업완료(판매자 처리)               → PICKUP_COMPLETED
 *  6. 취소완료(입금 마감 초과 자동)        → CANCEL_COMPLETED_PAYMENT_EXPIRED
 *  7. 취소완료(판매자 취소)               → CANCEL_COMPLETED_BY_SELLER
 *  8. 취소환불대기(판매자 환불 진행)       → CANCEL_REFUND_PENDING_BY_SELLER
 *  8-1. 취소환불대기(운영자가 취소완료를 되돌림, 입금 확인) → CANCEL_REFUND_PENDING_BY_ADMIN
 *  9. 취소환불완료(판매자 환불 완료)       → CANCEL_REFUND_COMPLETED
 * 10. 재입금안내(입금 마감 3시간 전 자동)   → PAYMENT_REMINDER
 */
export const USER_ORDER_ALIMTALK_TEMPLATE_IDS = {
  /** 템플릿1 예약신청: 주문 접수 안내 */
  RESERVATION_REQUESTED: "KA01TP260709143109474iuidaN5phmj",
  /** 템플릿2 입금대기: 계좌 입금 안내 */
  PAYMENT_PENDING: "KA01TP260709143633540gmoQcfz7sLJ",
  /**
   * 템플릿2-1 입금대기: 사장님이 예약을 확인하며 추가 금액을 더한 경우(기획 F-26, M-18). 템플릿2에 추가 금액 줄만 더한 글
   * (scripts/alimtalk-templates/templates.json의 PAYMENT_PENDING_EXTRA). 2027-01-02 등록하고 카카오 검수를 요청함 —
   * 보내기 전에 승인됐는지 물어봐서(SolapiService.isAlimtalkTemplateApproved) 승인 전이면 템플릿2가 나간다(결제금액은 더한 금액)
   */
  PAYMENT_PENDING_EXTRA: "KA01TP270102134821471vihHw7OPXID",
  /**
   * 템플릿3 예약확정 — 새 판(픽업 안내는 "전날" 간다는 실제대로, 기획 I-37, 2026-11-12 카카오 승인).
   * 옛 판 KA01TP260709145508054YJnDBsfzV72는 "픽업 당일 안내"라고 잘못 적혀 있어 쓰지 않는다
   */
  CONFIRMED: "KA01TP261111014958674xdLL1V3vr3Z",
  /** 템플릿4 픽업대기: 픽업 24시간 전 안내 */
  PICKUP_PENDING: "KA01TP260711094419831qn71D4Ab3vt",
  /** 템플릿5 픽업완료: 후기 유도 */
  PICKUP_COMPLETED: "KA01TP260709145612824117yMbaVRy5",
  /** 템플릿6 취소완료: 입금 마감 초과 자동 취소 */
  CANCEL_COMPLETED_PAYMENT_EXPIRED: "KA01TP260709151109731V2jPPrbpFSy",
  /** 템플릿7 취소완료: 판매자(스토어) 취소 */
  CANCEL_COMPLETED_BY_SELLER: "KA01TP260709151146942Qy7LHpaqUCO",
  /**
   * 템플릿8 취소환불대기: 판매자 환불 진행 안내.
   * 2026-11-18 카카오 승인 새 판 — 옛 판(KA01TP260709152017983qyEZLcjRAe4)과 같은 글·변수·버튼에
   * "환불받으실 계좌를 아직 알려 주지 않으셨다면 아래 버튼에서 입력해 주세요." 한 줄만 더함(기획 I-37 M-08,
   * scripts/alimtalk-templates/templates.json의 CANCEL_REFUND_PENDING_BY_SELLER_V2)
   */
  CANCEL_REFUND_PENDING_BY_SELLER: "KA01TP261116004948963xxOA6TPVmo2",
  /**
   * 템플릿8-1 취소환불대기: 운영자가 취소된 주문의 입금을 확인해 되돌림(관리자 환불 누락 관리, F-46).
   * 템플릿8은 "스토어 사정으로 취소"라 이 경우와 맞지 않아 따로 둔다(기획 I-37, 2026-11-11).
   * 2026-11-12 카카오 승인(scripts/alimtalk-templates/templates.json의 CANCEL_REFUND_PENDING_BY_ADMIN)
   */
  CANCEL_REFUND_PENDING_BY_ADMIN: "KA01TP261111014959727XZerqa1Ztms",
  /** 템플릿9 취소환불완료 */
  CANCEL_REFUND_COMPLETED: "KA01TP260709152105867mWUzCUiR1E8",
  /** 템플릿10 재입금안내: 입금 마감 3시간 전 안내 (30분 전 2차 안내도 동일 템플릿 재사용) */
  PAYMENT_REMINDER: "KA01TP260801104055878SSm3ZiqQQxF",
} as const;

/**
 * 카카오 WL 버튼 URL 등록 형식 (`https://`는 템플릿에 고정, web-user `paths.constant.ts`와 경로 일치).
 *
 * 공통 변수 #{도메인} · #{주문ID}는 `buildUserOrderAlimtalkLinkVariables`가 채웁니다.
 * - #{도메인}: `PUBLIC_USER_DOMAIN` 호스트 (예: picakes.com, staging.picakes.com)
 * - #{주문ID}: 주문 CUID (예: clx7abc123...)
 */
export const USER_ORDER_ALIMTALK_BUTTON_URLS = {
  /** 템플릿1·3·4·6·7·8·9 [주문 상세보기] */
  ORDER_DETAIL: "https://#{도메인}/order/#{주문ID}",
  /** 템플릿2·10 [입금 완료하기] — 주문 상세에서 입금 완료 처리 */
  PAYMENT_COMPLETE: "https://#{도메인}/order/#{주문ID}",
  /** 템플릿4 [길찾기] — 카카오맵 길찾기 (픽업대기 템플릿의 #{위도}·#{경도}·#{스토어명} 사용) */
  MAP_DIRECTION: "https://map.kakao.com/link/map/#{스토어명},#{위도},#{경도}",
  /** 템플릿5 [후기 작성하기] */
  REVIEW_WRITE: "https://#{도메인}/mypage/reviews/write?orderId=#{주문ID}",
} as const;
