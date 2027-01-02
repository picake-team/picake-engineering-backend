import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";

import { AiTokenKind } from "@apps/backend/infra/database/prisma/generated/client";
import { cleanUpAiConnections } from "@apps/backend/modules/ai-connect/utils/ai-connection.util";
import { getTestPrisma } from "@apps/backend/test/integration/db";
import { createTestConsumer } from "@apps/backend/test/integration/factories";

const DAY_MS = 24 * 60 * 60_000;

describe("AI 연결 정리 (integration)", () => {
  it("다 쓴 출입증과 이어지지 않은 허락을 지우고, 죽은 연결은 끊긴 것으로, 오래된 기록은 지운다", async () => {
    const prisma = getTestPrisma();
    const consumer = await createTestConsumer(prisma);
    const now = new Date();
    const ago = (days: number) => new Date(now.getTime() - days * DAY_MS);
    const connect = (
      name: string,
      data: { createdAt?: Date; connectedAt?: Date; revokedAt?: Date },
      tokens: { kind: AiTokenKind; expiresAt: Date; usedAt?: Date }[] = [],
    ) =>
      prisma.aiConnection.create({
        data: {
          id: name,
          consumerId: consumer.id,
          app: "claude",
          clientId: "c",
          redirectUri: "r",
          codeChallenge: "x",
          ...data,
          tokens: { create: tokens.map((token) => ({ ...token, tokenHash: randomUUID() })) },
        },
      });
    const { ACCESS, REFRESH } = AiTokenKind;
    await connect("alive", { connectedAt: ago(100) }, [
      { kind: ACCESS, expiresAt: ago(1) },
      { kind: REFRESH, expiresAt: ago(-80), usedAt: ago(2) },
      { kind: REFRESH, expiresAt: ago(-80) },
    ]);
    await connect("dead", { connectedAt: ago(100) }, [{ kind: REFRESH, expiresAt: ago(1) }]);
    await connect("never", { createdAt: ago(2) });
    await connect("waiting", {});
    await connect("old", { connectedAt: ago(500), revokedAt: ago(400) });
    await prisma.aiToolCall.createMany({
      data: [ago(400), ago(10)].map((createdAt) => ({
        connectionId: "alive",
        tool: "list_my_bookings",
        isSuccess: true,
        createdAt,
      })),
    });

    await cleanUpAiConnections(prisma, now, ago(365));

    const left = await prisma.aiConnection.findMany({
      orderBy: { id: "asc" },
      select: { id: true, revokedAt: true, _count: { select: { tokens: true, calls: true } } },
    });
    expect(left).toEqual([
      { id: "alive", revokedAt: null, _count: { tokens: 1, calls: 1 } },
      { id: "dead", revokedAt: now, _count: { tokens: 0, calls: 0 } },
      { id: "waiting", revokedAt: null, _count: { tokens: 0, calls: 0 } },
    ]);
  });
});
