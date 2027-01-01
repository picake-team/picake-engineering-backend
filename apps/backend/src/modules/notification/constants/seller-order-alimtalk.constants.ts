/**
 * 사장님 주문 알림톡(기획 I-38) 템플릿 ID. 원문은 `scripts/alimtalk-templates/templates.json`의
 * `SELLER_NEW_RESERVATION`·`SELLER_DEPOSIT_REPORTED`.
 *
 * 등록하면 나오는 ID를 카카오 검수가 끝나기 전에 넣어 둔다. 보내기 전에 승인됐는지 물어봐서(SolapiService.isAlimtalkTemplateApproved)
 * 승인되는 대로 저절로 보내기 시작한다. 2027-01-02에 등록하고 검수를 요청했다. 빈 값이면 그 알림은 보내지 않는다.
 */
export const SELLER_ORDER_ALIMTALK_TEMPLATE_IDS: {
  NEW_RESERVATION: string;
  DEPOSIT_REPORTED: string;
} = {
  /** 새 예약 안내: 손님이 예약을 신청함 */
  NEW_RESERVATION: "KA01TP270101204704569uDDuQ5G3nmz",
  /** 입금 확인 안내: 손님이 "입금 완료"를 누름 */
  DEPOSIT_REPORTED: "KA01TP270101204705755hK3EFr0XcFT",
};

export const SELLER_ORDER_ALIMTALK_LIMITS = {
  /** 앱 알림을 받는 사장님은 이만큼 지나도 그대로일 때만(채팅 알림톡과 같은 기준). 앱이 없으면 기다리지 않는다 */
  WAIT_MINUTES_WITH_PUSH: 60,
  /** 이보다 오래된 일은 보지 않는다(밤에 미뤄도 11시간). 처음 켤 때 옛 예약에 한꺼번에 가지 않게 */
  LOOKBACK_HOURS: 24,
  /** 한 번에 볼 예약 수(알림마다) */
  BATCH: 100,
  /** 하루 전체 상한(버그로 계속 보내 비용이 새는 것 막기) */
  DAILY_CAP: 200,
} as const;
