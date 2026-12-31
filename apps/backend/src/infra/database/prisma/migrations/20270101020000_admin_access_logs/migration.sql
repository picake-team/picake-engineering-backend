-- 관리자 접속 기록(개인정보의 안전성 확보조치 기준 제8조): 누가·언제·어디서·누구 것을·무엇을. 1년 뒤 서버가 지운다
-- CreateTable
CREATE TABLE "admin_access_logs" (
    "id" TEXT NOT NULL,
    "admin_id" TEXT NOT NULL,
    "admin_username" VARCHAR(120) NOT NULL,
    "ip" VARCHAR(45),
    "method" VARCHAR(8) NOT NULL,
    "route" VARCHAR(160) NOT NULL,
    "target_ids" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "status" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "admin_access_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "admin_access_logs_created_at_idx" ON "admin_access_logs"("created_at");

-- CreateIndex
CREATE INDEX "admin_access_logs_admin_id_created_at_idx" ON "admin_access_logs"("admin_id", "created_at");

