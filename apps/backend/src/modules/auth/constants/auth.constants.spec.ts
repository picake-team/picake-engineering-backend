import { describe, expect, it } from "vitest";

import { AUTH_ERROR_MESSAGES } from "@apps/backend/modules/auth/constants/auth.constants";

describe("AUTH_ERROR_MESSAGES — 화면에 그대로 보이는 소셜 로그인 실패 글", () => {
  it("개발 용어(OAuth·토큰 교환) 없이 할 일(다시 로그인)을 말한다(12-23 — 전에는 '카카오 OAuth 토큰 교환 실패')", () => {
    const socialFailures = [
      AUTH_ERROR_MESSAGES.GOOGLE_OAUTH_TOKEN_EXCHANGE_FAILED,
      AUTH_ERROR_MESSAGES.KAKAO_OAUTH_TOKEN_EXCHANGE_FAILED,
      AUTH_ERROR_MESSAGES.APPLE_OAUTH_TOKEN_EXCHANGE_FAILED,
      AUTH_ERROR_MESSAGES.NAVER_OAUTH_TOKEN_EXCHANGE_FAILED,
    ];
    for (const text of socialFailures) {
      expect(text).not.toMatch(/OAuth|토큰/);
      expect(text).toContain("다시 로그인해 주세요.");
    }
  });
});
