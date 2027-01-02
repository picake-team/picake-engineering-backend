-- 손님·사장님이 쓰는 AI 앱(Claude·ChatGPT 등)에 내 계정으로 일하게 허락한 것과 그 출입증·한 일(기획 I-110, 2027-01-02).
-- 새 표만 더하므로 옛 서버와 함께 돌아도 된다

-- CreateEnum
CREATE TYPE "AiTokenKind" AS ENUM ('CODE', 'ACCESS', 'REFRESH');

-- CreateTable
CREATE TABLE "ai_connections" (
    "id" TEXT NOT NULL,
    "consumer_id" TEXT,
    "seller_id" TEXT,
    "app" VARCHAR(20) NOT NULL,
    "client_id" VARCHAR(2000) NOT NULL,
    "redirect_uri" VARCHAR(1000) NOT NULL,
    "code_challenge" VARCHAR(128) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "connected_at" TIMESTAMP(3),
    "last_used_at" TIMESTAMP(3),
    "revoked_at" TIMESTAMP(3),

    CONSTRAINT "ai_connections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_tokens" (
    "token_hash" VARCHAR(64) NOT NULL,
    "connection_id" TEXT NOT NULL,
    "kind" "AiTokenKind" NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "used_at" TIMESTAMP(3),

    CONSTRAINT "ai_tokens_pkey" PRIMARY KEY ("token_hash")
);

-- CreateTable
CREATE TABLE "ai_tool_calls" (
    "id" TEXT NOT NULL,
    "connection_id" TEXT NOT NULL,
    "tool" VARCHAR(64) NOT NULL,
    "target_id" VARCHAR(64),
    "is_success" BOOLEAN NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_tool_calls_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ai_connections_consumer_id_idx" ON "ai_connections"("consumer_id");

-- CreateIndex
CREATE INDEX "ai_connections_seller_id_idx" ON "ai_connections"("seller_id");

-- CreateIndex
CREATE INDEX "ai_tokens_connection_id_idx" ON "ai_tokens"("connection_id");

-- CreateIndex
CREATE INDEX "ai_tokens_expires_at_idx" ON "ai_tokens"("expires_at");

-- CreateIndex
CREATE INDEX "ai_tool_calls_connection_id_created_at_idx" ON "ai_tool_calls"("connection_id", "created_at");

-- CreateIndex
CREATE INDEX "ai_tool_calls_created_at_idx" ON "ai_tool_calls"("created_at");

-- AddForeignKey
ALTER TABLE "ai_connections" ADD CONSTRAINT "ai_connections_consumer_id_fkey" FOREIGN KEY ("consumer_id") REFERENCES "consumers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_connections" ADD CONSTRAINT "ai_connections_seller_id_fkey" FOREIGN KEY ("seller_id") REFERENCES "sellers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_tokens" ADD CONSTRAINT "ai_tokens_connection_id_fkey" FOREIGN KEY ("connection_id") REFERENCES "ai_connections"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_tool_calls" ADD CONSTRAINT "ai_tool_calls_connection_id_fkey" FOREIGN KEY ("connection_id") REFERENCES "ai_connections"("id") ON DELETE CASCADE ON UPDATE CASCADE;
