-- 로그인을 서버에서 끊는다: 로그아웃한 출입증 하나(revoked_tokens)와, 한 계정의 모든 기기(tokens_valid_after)
ALTER TABLE "consumers" ADD COLUMN "tokens_valid_after" TIMESTAMP(3);
ALTER TABLE "sellers" ADD COLUMN "tokens_valid_after" TIMESTAMP(3);
ALTER TABLE "admins" ADD COLUMN "tokens_valid_after" TIMESTAMP(3);

CREATE TABLE "revoked_tokens" (
    "token_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "revoked_tokens_pkey" PRIMARY KEY ("token_hash")
);

CREATE INDEX "revoked_tokens_expires_at_idx" ON "revoked_tokens"("expires_at");

-- 관리자 출입증이 30일에서 12시간으로 짧아진다. 이미 나간 30일짜리는 여기서 끝낸다(관리자는 한 번 다시 로그인)
UPDATE "admins" SET "tokens_valid_after" = now() AT TIME ZONE 'UTC';
