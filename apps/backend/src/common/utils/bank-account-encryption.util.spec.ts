import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SentryUtil } from "@apps/backend/common/utils/sentry.util";
import {
  decryptBankAccountNumber,
  encryptBankAccountNumber,
  isEncryptedBankAccountNumber,
} from "@apps/backend/common/utils/bank-account-encryption.util";

const KEY = "ab".repeat(32);

describe("계좌번호 저장 암호화", () => {
  beforeEach(() => {
    vi.stubEnv("APPLE_REFRESH_TOKEN_ENCRYPTION_KEY", KEY);
    vi.spyOn(SentryUtil, "captureExceptionThrottled").mockReturnValue(true);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("암호문에는 번호가 보이지 않고, 풀면 하이픈까지 그대로다", () => {
    const stored = encryptBankAccountNumber("110-302-1234567");
    expect(stored).toMatch(/^enc:v1:[A-Za-z0-9_-]+$/);
    expect(stored).not.toContain("1234567");
    expect(isEncryptedBankAccountNumber(stored)).toBe(true);
    expect(decryptBankAccountNumber(stored)).toBe("110-302-1234567");
  });

  it("같은 번호도 저장할 때마다 다른 글이 된다(두 가게가 같은 계좌인지 DB에서 알 수 없게)", () => {
    expect(encryptBankAccountNumber("3333000000000")).not.toBe(
      encryptBankAccountNumber("3333000000000"),
    );
  });

  it("이미 암호화된 값은 두 번 하지 않고, 빈 값은 그대로 둔다", () => {
    const stored = encryptBankAccountNumber("3333000000000");
    expect(encryptBankAccountNumber(stored)).toBe(stored);
    expect(encryptBankAccountNumber("")).toBe("");
    expect(encryptBankAccountNumber(undefined)).toBeUndefined();
  });

  it("암호화 전에 저장된 번호와 null은 그대로 읽는다", () => {
    expect(decryptBankAccountNumber("110-302-1234567")).toBe("110-302-1234567");
    expect(decryptBankAccountNumber(null)).toBeNull();
    expect(decryptBankAccountNumber(undefined)).toBeNull();
  });

  it("키가 다르거나 값이 깨지면 암호문 대신 null을 돌려주고 Sentry에 남긴다(번호·암호문은 싣지 않음)", () => {
    const stored = encryptBankAccountNumber("110-302-1234567");
    expect(decryptBankAccountNumber(`${stored.slice(0, -2)}AA`)).toBeNull();
    expect(decryptBankAccountNumber("enc:v1:짧음")).toBeNull();
    vi.stubEnv("APPLE_REFRESH_TOKEN_ENCRYPTION_KEY", "cd".repeat(32));
    expect(decryptBankAccountNumber(stored)).toBeNull();
    const calls = vi.mocked(SentryUtil.captureExceptionThrottled).mock.calls;
    expect(calls).toHaveLength(3);
    expect(JSON.stringify(calls)).not.toContain("enc:v1:");
  });

  it("키가 없으면 평문으로 저장하지 않고 멈춘다", () => {
    vi.stubEnv("APPLE_REFRESH_TOKEN_ENCRYPTION_KEY", "");
    expect(() => encryptBankAccountNumber("110-302-1234567")).toThrow(/ENCRYPTION_KEY/);
  });
});
