import { createHash, randomBytes } from "node:crypto";

/** 코드·출입증 하나. 앞글자는 새어 나갔을 때 무엇인지 알아보게 */
export const newAiToken = (): string => `picake_ai_${randomBytes(32).toString("base64url")}`;

/** 표에는 원문 대신 이 값을 둔다 */
export const hashAiToken = (token: string): string =>
  createHash("sha256").update(token).digest("hex");

/** PKCE(S256): 코드를 받을 때 낸 값과 바꿀 때 낸 값이 한 짝인지 */
export const matchesChallenge = (verifier: string, challenge: string): boolean =>
  createHash("sha256").update(verifier).digest("base64url") === challenge;
