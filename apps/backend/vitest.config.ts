import swc from "unplugin-swc";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    tsconfigPaths: true,
  },
  plugins: [swc.vite()],
  test: {
    include: ["src/**/*.spec.ts"],
    environment: "node",
    globals: true,
    // 계좌번호 암호화(bank-account-encryption.util)를 쓰는 단위 시험용 가짜 키. 통합·e2e는 .env.test의 키를 쓴다
    env: { APPLE_REFRESH_TOKEN_ENCRYPTION_KEY: "ab".repeat(32) },
  },
});
