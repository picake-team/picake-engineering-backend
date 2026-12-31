import { ConfigService } from "@nestjs/config";
import { ServiceUnavailableException, UnauthorizedException } from "@nestjs/common";
import type { Request } from "express";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { mockDeep } from "vitest-mock-extended";

import { SentryUtil } from "@apps/backend/common/utils/sentry.util";
import { PrismaService } from "@apps/backend/infra/database/prisma.service";
import { AUDIENCE, TOKEN_TYPES } from "@apps/backend/modules/auth/constants/auth.constants";
import { JwtVerifiedPayload } from "@apps/backend/modules/auth/types/auth.types";

import { hashLoginToken } from "@apps/backend/modules/login-session/utils/login-token.util";

import { JwtStrategy } from "./jwt.strategy";

function buildConfigService(): ConfigService {
  return {
    get: vi.fn((key: string) => (key === "JWT_SECRET" ? "test-secret" : undefined)),
  } as unknown as ConfigService;
}

const REQ = { headers: { authorization: "Bearer token-1" } } as Request;

describe("JwtStrategy.validate", () => {
  const prismaMock = mockDeep<PrismaService>();
  let strategy: JwtStrategy;

  beforeEach(() => {
    vi.clearAllMocks();
    strategy = new JwtStrategy(buildConfigService(), prismaMock);
  });

  it("JWT_SECRET이 없으면 생성 시점에 에러를 던진다", () => {
    const noSecretConfig = { get: vi.fn(() => undefined) } as unknown as ConfigService;
    expect(() => new JwtStrategy(noSecretConfig, prismaMock)).toThrow();
  });

  it("sub 또는 aud가 없으면 거부한다", async () => {
    await expect(
      strategy.validate(REQ, { aud: AUDIENCE.CONSUMER } as JwtVerifiedPayload),
    ).rejects.toThrow(UnauthorizedException);
    await expect(strategy.validate(REQ, { sub: "id" } as JwtVerifiedPayload)).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it("가입표(type=register)로는 API를 부를 수 없다", async () => {
    await expect(
      strategy.validate(REQ, {
        aud: AUDIENCE.CONSUMER,
        type: "register",
      } as JwtVerifiedPayload),
    ).rejects.toThrow(UnauthorizedException);
    await expect(
      strategy.validate(REQ, {
        sub: "kakao-123",
        aud: AUDIENCE.CONSUMER,
        type: "register",
      } as JwtVerifiedPayload),
    ).rejects.toThrow(UnauthorizedException);
  });

  it("type이 access가 아니면 거부한다 (refresh 토큰으로 API 호출 시도 등)", async () => {
    await expect(
      strategy.validate(REQ, {
        sub: "consumer-1",
        aud: AUDIENCE.CONSUMER,
        type: TOKEN_TYPES.REFRESH,
      }),
    ).rejects.toThrow(UnauthorizedException);
  });

  it("consumer: 활성 계정이면 로그인 타입·id를 채워 반환한다", async () => {
    prismaMock.consumer.findUnique.mockResolvedValue({
      id: "consumer-1",
      phone: "01012345678",
      googleId: null,
      kakaoId: "kakao-1",
      appleId: null,
      isActive: true,
    } as any);

    const result = await strategy.validate(REQ, {
      sub: "consumer-1",
      aud: AUDIENCE.CONSUMER,
      type: TOKEN_TYPES.ACCESS,
    });

    expect(result).toMatchObject({
      id: "consumer-1",
      aud: AUDIENCE.CONSUMER,
      loginType: "kakao",
      loginId: "kakao-1",
    });
  });

  it("consumer: 계정이 없으면 거부한다", async () => {
    prismaMock.consumer.findUnique.mockResolvedValue(null);

    await expect(
      strategy.validate(REQ, {
        sub: "consumer-1",
        aud: AUDIENCE.CONSUMER,
        type: TOKEN_TYPES.ACCESS,
      }),
    ).rejects.toThrow(UnauthorizedException);
  });

  it("DB 오류처럼 토큰과 무관한 실패는 503(웹이 로그인을 지우지 않는 글)으로 돌려주고 Sentry에 남긴다(1분에 한 번)", async () => {
    const capture = vi
      .spyOn(SentryUtil, "captureExceptionThrottled")
      .mockImplementation(() => true);
    const dbError = new Error("Can't reach database server");
    prismaMock.consumer.findUnique.mockRejectedValue(dbError);

    const error = await strategy
      .validate(REQ, { sub: "consumer-1", aud: AUDIENCE.CONSUMER, type: TOKEN_TYPES.ACCESS })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ServiceUnavailableException);
    // 세 웹은 "ACCESS_TOKEN_INVALID" 글자를 보면 저장된 로그인을 지운다
    expect((error as Error).message).not.toContain("ACCESS_TOKEN_INVALID");
    expect(capture).toHaveBeenCalledWith("auth-jwt-validate-unexpected", 60_000, dbError, "error", {
      module: "auth-jwt",
      operation: "validate",
    });
    capture.mockRestore();
  });

  it("계정 없음 같은 정상적인 거부는 Sentry에 남기지 않는다", async () => {
    const capture = vi
      .spyOn(SentryUtil, "captureExceptionThrottled")
      .mockImplementation(() => true);
    prismaMock.consumer.findUnique.mockResolvedValue(null);

    await expect(
      strategy.validate(REQ, {
        sub: "consumer-1",
        aud: AUDIENCE.CONSUMER,
        type: TOKEN_TYPES.ACCESS,
      }),
    ).rejects.toThrow(UnauthorizedException);
    expect(capture).not.toHaveBeenCalled();
    capture.mockRestore();
  });

  it("consumer: 비활성 계정이면 거부한다", async () => {
    prismaMock.consumer.findUnique.mockResolvedValue({
      id: "consumer-1",
      isActive: false,
    } as any);

    await expect(
      strategy.validate(REQ, {
        sub: "consumer-1",
        aud: AUDIENCE.CONSUMER,
        type: TOKEN_TYPES.ACCESS,
      }),
    ).rejects.toThrow(UnauthorizedException);
  });

  it("seller: 활성 계정이면 sellerVerificationStatus를 포함해 반환한다", async () => {
    prismaMock.seller.findUnique.mockResolvedValue({
      id: "seller-1",
      phone: "01099998888",
      googleId: "google-1",
      kakaoId: null,
      isActive: true,
      sellerVerificationStatus: "BUSINESS_VERIFIED",
    } as any);

    const result = await strategy.validate(REQ, {
      sub: "seller-1",
      aud: AUDIENCE.SELLER,
      type: TOKEN_TYPES.ACCESS,
    });

    expect(result).toMatchObject({
      id: "seller-1",
      aud: AUDIENCE.SELLER,
      loginType: "google",
      sellerVerificationStatus: "BUSINESS_VERIFIED",
    });
  });

  it("admin: 활성 계정이면 그대로 반환한다", async () => {
    prismaMock.admin.findUnique.mockResolvedValue({
      id: "admin-1",
      username: "seed_admin",
      isActive: true,
      approvalStatus: "APPROVED",
    } as any);

    const result = await strategy.validate(REQ, {
      sub: "admin-1",
      aud: AUDIENCE.ADMIN,
      type: TOKEN_TYPES.ACCESS,
    });

    expect(result).toMatchObject({ id: "admin-1", aud: AUDIENCE.ADMIN, username: "seed_admin" });
  });

  it("admin totp_setup_pending: OTP 미등록 상태에서만 허용한다", async () => {
    prismaMock.admin.findUnique.mockResolvedValue({
      id: "admin-1",
      username: "seed_admin",
      isActive: true,
      isTotpEnabled: false,
    } as any);

    const result = await strategy.validate(REQ, {
      sub: "admin-1",
      aud: AUDIENCE.ADMIN,
      type: TOKEN_TYPES.TOTP_SETUP_PENDING,
    });

    expect(result).toMatchObject({ id: "admin-1", type: TOKEN_TYPES.TOTP_SETUP_PENDING });
  });

  it("admin: 승인된 관리자만 통과한다(승인을 거두면 받아 둔 출입증도 막힘)", async () => {
    const payload = { sub: "admin-1", aud: AUDIENCE.ADMIN, type: TOKEN_TYPES.ACCESS };
    const row = { id: "admin-1", username: "seed_admin", isActive: true };
    prismaMock.admin.findUnique.mockResolvedValue({ ...row, approvalStatus: "APPROVED" } as any);
    await expect(strategy.validate(REQ, payload)).resolves.toMatchObject({ id: "admin-1" });

    prismaMock.admin.findUnique.mockResolvedValue({ ...row, approvalStatus: "REJECTED" } as any);
    await expect(strategy.validate(REQ, payload)).rejects.toThrow(UnauthorizedException);
  });

  it("로그아웃한 출입증은 거부한다", async () => {
    prismaMock.consumer.findUnique.mockResolvedValue({ id: "consumer-1", isActive: true } as any);
    const payload = { sub: "consumer-1", aud: AUDIENCE.CONSUMER, type: TOKEN_TYPES.ACCESS };
    prismaMock.revokedToken.findUnique.mockResolvedValue(null);
    await expect(strategy.validate(REQ, payload)).resolves.toMatchObject({ id: "consumer-1" });

    prismaMock.revokedToken.findUnique.mockResolvedValue({ tokenHash: "hash" } as any);
    await expect(strategy.validate(REQ, payload)).rejects.toThrow(UnauthorizedException);
    expect(prismaMock.revokedToken.findUnique).toHaveBeenLastCalledWith(
      expect.objectContaining({ where: { tokenHash: hashLoginToken("token-1") } }),
    );
  });

  it.each([AUDIENCE.CONSUMER, AUDIENCE.SELLER, AUDIENCE.ADMIN])(
    "모든 기기 로그인을 끊으면 그 전에 만든 출입증만 거부한다(%s)",
    async (aud) => {
      prismaMock.revokedToken.findUnique.mockResolvedValue(null);
      const cutoff = new Date("2027-01-02T03:04:05.500Z");
      prismaMock[aud].findUnique.mockResolvedValue({
        id: "a1",
        isActive: true,
        approvalStatus: "APPROVED",
        tokensValidAfter: cutoff,
      } as never);
      const at = (seconds: number) =>
        strategy.validate(REQ, {
          sub: "a1",
          aud,
          type: TOKEN_TYPES.ACCESS,
          iat: Math.floor(cutoff.getTime() / 1000) + seconds,
        });
      await expect(at(-60)).rejects.toThrow(UnauthorizedException);
      await expect(at(0)).rejects.toThrow(UnauthorizedException);
      await expect(at(1)).resolves.toMatchObject({ id: "a1" });
    },
  );

  it("admin totp_setup_pending: 이미 OTP가 활성화되어 있으면 거부한다", async () => {
    prismaMock.admin.findUnique.mockResolvedValue({
      id: "admin-1",
      username: "seed_admin",
      isActive: true,
      isTotpEnabled: true,
    } as any);

    await expect(
      strategy.validate(REQ, {
        sub: "admin-1",
        aud: AUDIENCE.ADMIN,
        type: TOKEN_TYPES.TOTP_SETUP_PENDING,
      }),
    ).rejects.toThrow(UnauthorizedException);
  });

  it("admin totp_setup_pending 토큰인데 aud가 admin이 아니면 거부한다", async () => {
    await expect(
      strategy.validate(REQ, {
        sub: "consumer-1",
        aud: AUDIENCE.CONSUMER,
        type: TOKEN_TYPES.TOTP_SETUP_PENDING,
      }),
    ).rejects.toThrow(UnauthorizedException);
  });
});
