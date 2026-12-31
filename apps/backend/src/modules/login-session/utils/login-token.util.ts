import { createHash } from "node:crypto";

/** 로그아웃한 출입증을 원문 대신 남기는 값 */
export function hashLoginToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/**
 * 모든 기기 로그인을 끊은 시각보다 먼저 만든 출입증인지.
 * iat는 초 아래를 버린 값이라, 끊은 것과 같은 1초에 만든 출입증도 먼저 만든 것으로 본다.
 */
export function isIssuedBeforeCutoff(
  iat: number | undefined,
  cutoff: Date | null | undefined,
): boolean {
  return !!cutoff && (iat ?? 0) * 1000 < cutoff.getTime();
}
