import type { ConfigService } from "@nestjs/config";
import type { JwtService } from "@nestjs/jwt";
import type { Server, Socket } from "socket.io";
import { afterEach, describe, expect, it, vi } from "vitest";
import { JsonWebTokenError, TokenExpiredError } from "jsonwebtoken";

import { SentryUtil } from "@apps/backend/common/utils/sentry.util";
import type { PrismaService } from "@apps/backend/infra/database/prisma.service";
import { AUDIENCE, TOKEN_TYPES } from "@apps/backend/modules/auth/constants/auth.constants";
import { NotificationGateway } from "@apps/backend/modules/notification/gateways/notification.gateway";

function build(options: {
  verify: () => Promise<unknown>;
  findUnique?: () => Promise<unknown>;
  revoked?: boolean;
}) {
  const captured = vi.spyOn(SentryUtil, "captureExceptionThrottled").mockReturnValue(true);
  const direct = vi.spyOn(SentryUtil, "captureException").mockImplementation(() => undefined);
  const gateway = new NotificationGateway(
    { verifyAsync: options.verify } as unknown as JwtService,
    { get: () => undefined } as unknown as ConfigService,
    {
      consumer: { findUnique: options.findUnique ?? (async () => ({ id: "c1", isActive: true })) },
      revokedToken: { findUnique: async () => (options.revoked ? { tokenHash: "hash" } : null) },
    } as unknown as PrismaService,
  );
  const emit = vi.fn();
  const disconnect = vi.fn();
  const client = {
    id: "socket-1",
    data: {},
    handshake: { auth: { token: "token" }, query: {}, headers: {} },
    emit,
    disconnect,
  } as unknown as Socket;
  return { gateway, client, emit, disconnect, captured, direct };
}

describe("실시간 알림 접속 확인", () => {
  afterEach(() => vi.restoreAllMocks());

  it("만료·틀린 출입증은 Sentry에 남기지 않고 이유 코드로 알린다(켜 둔 탭이 30초마다 되풀이하던 것)", async () => {
    const expired = build({
      verify: async () => {
        throw new TokenExpiredError("jwt expired", new Date(0));
      },
    });
    await expired.gateway.handleConnection(expired.client);
    expect(expired.emit).toHaveBeenCalledWith("error", {
      message: "jwt expired",
      code: "TOKEN_EXPIRED",
    });
    expect(expired.disconnect).toHaveBeenCalledWith(true);
    expect(expired.captured).not.toHaveBeenCalled();
    expect(expired.direct).not.toHaveBeenCalled();

    const fake = build({
      verify: async () => {
        throw new JsonWebTokenError("invalid signature");
      },
    });
    await fake.gateway.handleConnection(fake.client);
    expect(fake.emit).toHaveBeenCalledWith("error", {
      message: "invalid signature",
      code: "INVALID_TOKEN",
    });
    expect(fake.captured).not.toHaveBeenCalled();
  });

  it("DB 오류는 1분에 한 번만 남기고, 서버 안쪽 오류 글은 내보내지 않는다", async () => {
    const down = build({
      verify: async () => ({ sub: "c1", aud: AUDIENCE.CONSUMER, type: TOKEN_TYPES.ACCESS }),
      findUnique: async () => {
        throw new Error("Can't reach database server at `localhost:5432`");
      },
    });
    await down.gateway.handleConnection(down.client);
    expect(down.captured).toHaveBeenCalledWith(
      "notification-gateway-connect",
      60_000,
      expect.any(Error),
      "warning",
      { module: "notification-gateway", operation: "handle-connection" },
    );
    expect(down.direct).not.toHaveBeenCalled();
    expect(down.emit).toHaveBeenCalledWith("error", {
      message: "Connection check failed",
      code: "AUTH_ERROR",
    });
  });

  it("로그아웃했거나 모든 기기 로그인을 끊은 뒤의 출입증은 붙지 못한다", async () => {
    const payload = { sub: "c1", aud: AUDIENCE.CONSUMER, type: TOKEN_TYPES.ACCESS, iat: 1000 };
    const loggedOut = build({ verify: async () => payload, revoked: true });
    const cutOff = build({
      verify: async () => payload,
      findUnique: async () => ({ id: "c1", isActive: true, tokensValidAfter: new Date(1001e3) }),
    });
    for (const t of [loggedOut, cutOff]) {
      await t.gateway.handleConnection(t.client);
      expect(t.emit).toHaveBeenCalledWith("error", {
        message: "Token revoked",
        code: "TOKEN_EXPIRED",
      });
      expect(t.disconnect).toHaveBeenCalledWith(true);
    }
  });

  it("로그인을 끊으면 이미 붙어 있는 화면도 끊는다", async () => {
    const t = build({
      verify: async () => ({ sub: "c1", aud: AUDIENCE.CONSUMER, type: TOKEN_TYPES.ACCESS }),
    });
    const disconnectSockets = vi.fn();
    const inRooms = vi.fn().mockReturnValue({ disconnectSockets });
    t.gateway.server = { in: inRooms } as unknown as Server;
    t.gateway.disconnectUser("c1");
    expect(inRooms).not.toHaveBeenCalled();

    await t.gateway.handleConnection(t.client);
    t.gateway.disconnectUser("c1");
    expect(inRooms).toHaveBeenCalledWith(["socket-1"]);
    expect(disconnectSockets).toHaveBeenCalledWith(true);
  });
});
