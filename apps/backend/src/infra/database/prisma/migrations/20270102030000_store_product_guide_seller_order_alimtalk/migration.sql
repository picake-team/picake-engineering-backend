-- 모든 상품 상세 아래에 똑같이 보이는 안내(스토어에 한 번만 적음). 비어 있으면 안 보인다
ALTER TABLE "stores" ADD COLUMN "product_guide" TEXT;

-- 사장님에게 새 예약·입금 알림톡을 보낸 시각(기획 I-38). 보내기 전에 적어 두 번 보내지 않는다
ALTER TABLE "orders" ADD COLUMN "seller_request_alimtalk_at" TIMESTAMP(3);
ALTER TABLE "orders" ADD COLUMN "seller_deposit_alimtalk_at" TIMESTAMP(3);
