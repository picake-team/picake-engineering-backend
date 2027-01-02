import type { Prisma } from "@apps/backend/infra/database/prisma/generated/client";
import { AUDIENCE, type AudienceConst } from "@apps/backend/modules/auth/constants/auth.constants";

const DAY_MS = 24 * 60 * 60_000;

/** 이 사람의 연결만 고르는 조건 */
export const ownerOf = (audience: AudienceConst, accountId: string) =>
  audience === AUDIENCE.SELLER ? { sellerId: accountId } : { consumerId: accountId };

/** 연결을 끊고 출입증을 지운다. 모든 기기 로그인 끊기도 이것을 부른다 */
export async function endAiConnections(
  tx: Prisma.TransactionClient,
  where: Prisma.AiConnectionWhereInput,
): Promise<void> {
  await tx.aiConnection.updateMany({
    where: { ...where, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  await tx.aiToken.deleteMany({ where: { connection: where } });
}

/**
 * 하루 한 번 정리: 다 쓴 코드·출입증을 지우고, 허락만 하고 잇지 않은 것을 지우고, 오래 쓰지 않아 남은 출입증이 없는
 * 연결은 끊긴 것으로 적는다. 끊긴 지·일한 지 `logsBefore`보다 오래된 기록도 지운다
 */
export async function cleanUpAiConnections(
  db: Prisma.TransactionClient,
  now: Date,
  logsBefore: Date,
): Promise<number> {
  const yesterday = new Date(now.getTime() - DAY_MS);
  const results = [
    await db.aiToken.deleteMany({
      where: { OR: [{ expiresAt: { lt: now } }, { usedAt: { lt: yesterday } }] },
    }),
    await db.aiConnection.deleteMany({
      where: {
        OR: [
          { connectedAt: null, createdAt: { lt: yesterday } },
          { revokedAt: { lt: logsBefore } },
        ],
      },
    }),
    await db.aiConnection.updateMany({
      where: { connectedAt: { not: null }, revokedAt: null, tokens: { none: {} } },
      data: { revokedAt: now },
    }),
    await db.aiToolCall.deleteMany({ where: { createdAt: { lt: logsBefore } } }),
  ];
  return results.reduce((sum, { count }) => sum + count, 0);
}
