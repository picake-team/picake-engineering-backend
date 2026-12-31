import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "crypto";
import { SentryUtil } from "@apps/backend/common/utils/sentry.util";

/**
 * 계좌번호 저장 암호화(가게 정산 계좌 `stores.bank_account_number`, 손님 환불 계좌 `orders.refund_bank_account_number`).
 * 「개인정보의 안전성 확보조치 기준」 제7조 제2항 제6호 — 이용자의 계좌번호는 암호화해 저장한다(2026-12-31).
 *
 * - DB에 쓰기 직전에 `encryptBankAccountNumber`, 읽은 직후에 `decryptBankAccountNumber`. 화면·알림톡·비교에는 푼 값만 쓴다.
 *   같은 번호도 저장할 때마다 다른 글이 되므로 DB에서 계좌번호로 찾거나 비교할 수 없다(null인지는 볼 수 있다).
 * - 저장 형식 `enc:v1:{base64url(iv 12 + 인증 태그 16 + 암호문)}`, AES-256-GCM.
 *   `enc:v1:`로 시작하지 않는 값은 암호화 전에 저장된 것이라 그대로 돌려준다.
 * - 키는 이미 있는 `APPLE_REFRESH_TOKEN_ENCRYPTION_KEY`에서 계좌 전용으로 따로 만든다(HKDF). 그 비밀값을 바꾸면
 *   저장된 계좌번호도 풀 수 없으니, 바꿀 때는 먼저 풀어서 새 키로 다시 저장한다.
 */
const PREFIX = "enc:v1:";
const ALGORITHM = "aes-256-gcm";
const IV_BYTES = 12;
const TAG_BYTES = 16;
const KEY_INFO = "picake:bank-account:v1";

let cached: { source: string; key: Buffer } | null = null;

function bankAccountKey(): Buffer {
  const source = process.env.APPLE_REFRESH_TOKEN_ENCRYPTION_KEY ?? "";
  if (!/^[0-9a-f]{64}$/i.test(source)) {
    throw new Error("APPLE_REFRESH_TOKEN_ENCRYPTION_KEY가 없거나 32byte(hex 64자)가 아닙니다.");
  }
  if (cached?.source !== source) {
    const key = hkdfSync("sha256", Buffer.from(source, "hex"), Buffer.alloc(0), KEY_INFO, 32);
    cached = { source, key: Buffer.from(key) };
  }
  return cached.key;
}

export function isEncryptedBankAccountNumber(stored: string): boolean {
  return stored.startsWith(PREFIX);
}

/** 저장할 값. 없는 값(undefined는 Prisma에서 "바꾸지 않음")·빈 값은 그대로, 이미 암호화된 값은 두 번 하지 않는다 */
export function encryptBankAccountNumber<T extends string | undefined>(plain: T): T | string {
  if (!plain || isEncryptedBankAccountNumber(plain)) return plain;
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, bankAccountKey(), iv);
  const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return PREFIX + Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64url");
}

/**
 * DB에서 읽은 값을 푼다. 풀지 못하면(키가 바뀜·값이 깨짐) 암호문을 화면에 내보내거나 주문 화면 전체를 막지 않고
 * `null`(계좌 없음)로 두고 Sentry에 남긴다.
 */
export function decryptBankAccountNumber(stored: string | null | undefined): string | null {
  if (stored === null || stored === undefined) return null;
  if (!isEncryptedBankAccountNumber(stored)) return stored;
  try {
    const raw = Buffer.from(stored.slice(PREFIX.length), "base64url");
    const decipher = createDecipheriv(ALGORITHM, bankAccountKey(), raw.subarray(0, IV_BYTES), {
      authTagLength: TAG_BYTES,
    });
    decipher.setAuthTag(raw.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
    return Buffer.concat([
      decipher.update(raw.subarray(IV_BYTES + TAG_BYTES)),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    SentryUtil.captureExceptionThrottled(
      "bank-account-decrypt",
      60 * 60_000,
      new Error("저장된 계좌번호를 풀지 못함(키가 바뀌었거나 값이 깨짐)"),
      "error",
      { module: "bank-account-encryption", operation: "decrypt" },
    );
    return null;
  }
}
