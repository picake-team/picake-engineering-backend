-- 예시 스토어·심사용 가게의 예시 환불 규정을 판매자 화면의 "3일 전까지 전액 환불" 카드와 같은 글로 바꾼다(2027-01-02).
-- "환불 불가"라고만 적은 예시가 공정거래위원회 지침(2026-12-31)과 어긋나서. 칸은 그대로라 옛 서버와 함께 돌아도 된다.
-- 예전 예시 글과 똑같을 때만 — 사장님이나 운영자가 고친 규정과 실제 가게는 건드리지 않는다.
UPDATE "stores"
SET "refund_cancellation_policy" = '{"rules":[{"daysBeforePickup":3,"refundDescription":"이날까지 취소하면 전액 환불"},{"daysBeforePickup":2,"refundDescription":"이날까지 취소하면 50% 환불"},{"daysBeforePickup":1,"refundDescription":"이날부터는 제작을 시작해 환불이 어려워요"}]}'::jsonb
WHERE "business_no" IN ('DEMO-STORE', 'REVIEW-STORE')
  AND "refund_cancellation_policy" = '{"rules":[{"daysBeforePickup":3,"refundDescription":"결제 금액 전액 환불"},{"daysBeforePickup":1,"refundDescription":"결제 금액의 50% 환불"},{"daysBeforePickup":0,"refundDescription":"환불 불가"}]}'::jsonb;
