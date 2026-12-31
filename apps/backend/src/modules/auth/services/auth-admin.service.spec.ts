import { BadRequestException, UnauthorizedException } from "@nestjs/common";
import * as speakeasy from "speakeasy";
import { describe, expect, it, vi } from "vitest";

// 비밀번호 비교를 몇 번 했는지 보려고 실제 bcrypt를 감싼다
const compareSpy = vi.hoisted(() => ({ calls: 0 }));
vi.mock("bcrypt", async (importOriginal) => {
  const actual = await importOriginal<typeof import("bcrypt")>();
  return {
    ...actual,
    compare: (data: string, hash: string) => {
      compareSpy.calls += 1;
      return actual.compare(data, hash);
    },
  };
});

import { ACT_AS_ERROR_MESSAGES } from "@apps/backend/modules/act-as/constants/act-as.constants";
import {
  AUDIENCE,
  AUTH_ERROR_MESSAGES,
  TOKEN_TYPES,
} from "@apps/backend/modules/auth/constants/auth.constants";
import { AuthAdminService } from "@apps/backend/modules/auth/services/auth-admin.service";

const SECRET = speakeasy.generateSecret({ length: 20 }).base32;
const REQUEST = { method: "POST", originalUrl: "/v1/admin/auth/login/totp-verify", ip: "1.2.3.4" };

function makeService(admin: Record<string, unknown> | null = null) {
  const row = admin ?? {
    id: "admin-1",
    username: "operator",
    isActive: true,
    approvalStatus: "APPROVED",
    isTotpEnabled: true,
    totpSecret: SECRET,
  };
  const prisma = { admin: { findUnique: vi.fn().mockResolvedValue(row), update: vi.fn() } };
  const jwtUtil = {
    verifyToken: vi
      .fn()
      .mockResolvedValue({ sub: "admin-1", type: TOKEN_TYPES.TOTP_PENDING, aud: AUDIENCE.ADMIN }),
    generateTokenPair: vi.fn().mockResolvedValue({ accessToken: "a", refreshToken: "r" }),
  };
  const opsAlert = { notifyAdminLoginOtpLocked: vi.fn().mockResolvedValue(true) };
  const accessLog = { record: vi.fn().mockResolvedValue(undefined) };
  const service = new AuthAdminService(
    prisma as never,
    jwtUtil as never,
    {} as never,
    opsAlert as never,
    accessLog as never,
  );
  return { service, prisma, jwtUtil, opsAlert, accessLog };
}

const verify = (service: AuthAdminService, totpCode: string) =>
  service.verifyTotpLogin({ totpPendingToken: "pending", totpCode } as never, REQUEST);

/** 맞을 수 없는 코드(지금 코드와 앞뒤 30초 코드를 피함) */
function wrongCode(): string {
  const near = [-1, 0, 1].map((step) =>
    speakeasy.totp({ secret: SECRET, encoding: "base32", time: Date.now() / 1000 + step * 30 }),
  );
  for (let i = 0; i < 1_000_000; i++) {
    const c = String(i).padStart(6, "0");
    if (!near.includes(c)) return c;
  }
  throw new Error("unreachable");
}

describe("관리자 로그인 2단계 OTP(12-22 검토)", () => {
  it("5번 틀리면 막고 운영 알림을 한 번 보내며, 막힌 동안은 맞는 코드도 받지 않는다", async () => {
    const { service, jwtUtil, opsAlert } = makeService();
    const bad = wrongCode();
    for (let i = 0; i < 5; i++) {
      await expect(verify(service, bad)).rejects.toThrow(AUTH_ERROR_MESSAGES.OTP_CODE_INVALID);
    }
    expect(opsAlert.notifyAdminLoginOtpLocked).toHaveBeenCalledTimes(1);
    expect(opsAlert.notifyAdminLoginOtpLocked).toHaveBeenCalledWith(
      expect.objectContaining({ adminUsername: "operator", failures: 5 }),
    );

    const good = speakeasy.totp({ secret: SECRET, encoding: "base32" });
    await expect(verify(service, good)).rejects.toThrow(ACT_AS_ERROR_MESSAGES.OTP_LOCKED);
    expect(jwtUtil.generateTokenPair).not.toHaveBeenCalled();
  });

  it("맞는 코드는 한 번만 — 같은 코드로 두 번 들어가지 않는다", async () => {
    const { service, jwtUtil, accessLog } = makeService();
    const good = speakeasy.totp({ secret: SECRET, encoding: "base32" });
    await expect(verify(service, good)).resolves.toEqual({ accessToken: "a", refreshToken: "r" });
    await expect(verify(service, good)).rejects.toBeInstanceOf(BadRequestException);
    await expect(verify(service, good)).rejects.toThrow(ACT_AS_ERROR_MESSAGES.OTP_REUSED);
    expect(jwtUtil.generateTokenPair).toHaveBeenCalledTimes(1);
    // 들어온 한 번만 접속 기록에 남긴다
    expect(accessLog.record).toHaveBeenCalledTimes(1);
    expect(accessLog.record).toHaveBeenCalledWith(
      expect.objectContaining({ id: "admin-1", username: "operator" }),
      REQUEST,
      200,
    );
  });
});

describe("관리자 로그인 1단계(12-22 검토)", () => {
  it("없는 아이디도 비밀번호 비교를 한 번 하고 같은 오류를 낸다(응답 시간으로 아이디를 가려내지 못하게)", async () => {
    const { service, prisma } = makeService();
    prisma.admin.findUnique.mockResolvedValue(null);
    compareSpy.calls = 0;
    await expect(
      service.login({ username: "nobody", password: "whatever-123" } as never),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(compareSpy.calls).toBe(1);
  });
});
