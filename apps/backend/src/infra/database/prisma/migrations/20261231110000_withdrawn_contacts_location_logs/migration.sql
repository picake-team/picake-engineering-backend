-- 탈퇴한 손님의 지난 주문에 든 이름·번호·환불 계좌·사유를 나눠 보관하는 표(손님 처리방침 v1.12 제4조)와
-- 위치정보 이용사실 확인자료 표(위치정보법 제16조 ②). 새 표만 더하므로 옛 서버도 그대로 돈다.
-- 이미 탈퇴한 손님의 주문은 서버가 켜질 때 매일 정리(DataRetentionService)가 옮긴다.
CREATE TYPE "LocationUsagePurpose" AS ENUM ('NEARBY_SORT', 'MAP', 'AREA_NAME');

CREATE TABLE "withdrawn_order_contacts" (
    "order_id" TEXT NOT NULL,
    "reservation_contact_name" TEXT,
    "reservation_phone" TEXT,
    "depositor_name" TEXT,
    "user_cancel_reason" TEXT,
    "refund_request_reason" TEXT,
    "refund_bank_name" "StoreBankName",
    "refund_bank_account_number" TEXT,
    "refund_account_holder_name" TEXT,
    "keep_until" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "withdrawn_order_contacts_pkey" PRIMARY KEY ("order_id")
);
CREATE INDEX "withdrawn_order_contacts_keep_until_idx" ON "withdrawn_order_contacts"("keep_until");
ALTER TABLE "withdrawn_order_contacts" ADD CONSTRAINT "withdrawn_order_contacts_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "location_usage_logs" (
    "id" TEXT NOT NULL,
    "consumer_id" TEXT NOT NULL,
    "purpose" "LocationUsagePurpose" NOT NULL,
    "used_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "location_usage_logs_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "location_usage_logs_consumer_id_used_at_idx" ON "location_usage_logs"("consumer_id", "used_at");
CREATE INDEX "location_usage_logs_used_at_idx" ON "location_usage_logs"("used_at");
ALTER TABLE "location_usage_logs" ADD CONSTRAINT "location_usage_logs_consumer_id_fkey" FOREIGN KEY ("consumer_id") REFERENCES "consumers"("id") ON DELETE CASCADE ON UPDATE CASCADE;
