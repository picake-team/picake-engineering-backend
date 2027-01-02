-- 사장님 통계(기획 I-119): 손님이 스토어·상품 화면에서 한 일(봄·시작·보냄·문의)을 센다.
-- 기기 임의 값은 스토어마다 다르게 바꿔(sha256) 저장하고 계정·이름·IP는 저장하지 않는다. 190일 지나면 지운다.
CREATE TYPE "StoreVisitKind" AS ENUM ('STORE_VIEW', 'PRODUCT_VIEW', 'REQUEST_START', 'REQUEST_SENT', 'INQUIRY_KAKAO', 'INQUIRY_PHONE', 'INQUIRY_INSTAGRAM', 'OWN_DEVICE');

CREATE TYPE "StoreVisitSource" AS ENUM ('LINK', 'HOME', 'SEARCH', 'MAP', 'OUTSIDE_SEARCH', 'SAVED', 'OTHER');

CREATE TABLE "store_visits" (
    "id" TEXT NOT NULL,
    "store_id" TEXT NOT NULL,
    "visitor_key" VARCHAR(32) NOT NULL,
    "kind" "StoreVisitKind" NOT NULL,
    "product_id" TEXT NOT NULL DEFAULT '',
    "source" "StoreVisitSource",
    "slot" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "store_visits_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "store_visits_store_id_visitor_key_kind_product_id_slot_key" ON "store_visits"("store_id", "visitor_key", "kind", "product_id", "slot");

CREATE INDEX "store_visits_store_id_created_at_idx" ON "store_visits"("store_id", "created_at");

CREATE INDEX "store_visits_created_at_idx" ON "store_visits"("created_at");

ALTER TABLE "store_visits" ADD CONSTRAINT "store_visits_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE CASCADE ON UPDATE CASCADE;
