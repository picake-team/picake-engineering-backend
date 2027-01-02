-- 사장님이 예약을 확인할 때 더하는 추가 금액과 그 내용(기획 F-26, 2027-01-02).
-- 더하기만 한다: 기본값이 있어 옛 서버가 예약을 만들어도 그대로 되고, total_price에는 추가 금액까지 들어 있어
-- 옛 서버로 되돌려도 손님이 낼 금액은 맞다.
ALTER TABLE "orders"
  ADD COLUMN "extra_price" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "extra_price_reason" TEXT;
