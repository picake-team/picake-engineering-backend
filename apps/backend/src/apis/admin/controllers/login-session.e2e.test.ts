import request from "supertest";
import { describe, expect, it } from "vitest";

import { ADMIN_API_KEY_HEADER } from "@apps/backend/modules/admin-api-key/constants/admin-api-key.constants";
import { AdminApiKeyService } from "@apps/backend/modules/admin-api-key/services/admin-api-key.service";
import { AUDIENCE, AUTH_ERROR_MESSAGES } from "@apps/backend/modules/auth/constants/auth.constants";
import { setupActAs } from "@apps/backend/test/e2e/act-as.helper";
import { getTestApp } from "@apps/backend/test/e2e/app";
import { createTestConsumer } from "@apps/backend/test/integration/factories";

/** iat가 초 단위라, 끊은 뒤 새 출입증이 살아 있는지 보려면 다음 초까지 기다린다 */
const nextSecond = () => new Promise((r) => setTimeout(r, 1000 - (Date.now() % 1000) + 5));

/** 로그아웃과 모든 기기 로그인 끊기를 실제 HTTP로 */
describe("로그인 끊기 (e2e)", () => {
  async function build() {
    const app = getTestApp();
    const t = await setupActAs(app);
    const consumer = await createTestConsumer(t.prisma);
    const login = async (aud: "consumer" | "seller" | "admin", sub: string) =>
      `Bearer ${await t.jwtUtil.generateAccessToken({ sub, aud })}`;
    const me = (aud: string, auth: string) =>
      request(app.getHttpServer()).get(`/v1/${aud}/auth/me`).set("Authorization", auth);
    const post = (path: string, auth: string) =>
      request(app.getHttpServer()).post(path).set("Authorization", auth);
    return { ...t, app, consumer, login, me, post };
  }

  it("로그아웃한 출입증만 막히고 다른 기기는 그대로다(손님·사장님·관리자)", async () => {
    const t = await build();
    const accounts = [
      { aud: AUDIENCE.CONSUMER, id: t.consumer.id },
      { aud: AUDIENCE.SELLER, id: t.seller.id },
      { aud: AUDIENCE.ADMIN, id: t.admin.id },
    ];
    const phone = await Promise.all(accounts.map((a) => t.login(a.aud, a.id)));
    await nextSecond();
    const pc = await Promise.all(accounts.map((a) => t.login(a.aud, a.id)));

    for (const [i, { aud }] of accounts.entries()) {
      expect((await t.me(aud, phone[i])).status).toBe(200);
      expect((await t.post(`/v1/${aud}/auth/logout`, phone[i])).status).toBe(200);
      const after = await t.me(aud, phone[i]);
      expect(after.status).toBe(401);
      expect(after.body.data.message).toBe(AUTH_ERROR_MESSAGES.ACCESS_TOKEN_EXPIRED);
      expect((await t.me(aud, pc[i])).status).toBe(200);
    }
    // 원문은 남기지 않는다
    const rows = await t.prisma.revokedToken.findMany();
    expect(rows).toHaveLength(3);
    expect(rows.every((r) => /^[0-9a-f]{64}$/.test(r.tokenHash))).toBe(true);
    // 대신 입력 출입증은 자기 [끝내기]로만
    expect((await t.post("/v1/seller/auth/logout", (await t.actAs()).auth)).status).toBe(403);
  });

  it("관리자가 회원의 모든 기기 로그인을 끊으면 앱 알림도 끊기고, 다시 로그인하면 쓸 수 있다", async () => {
    const t = await build();
    const consumerAuth = await t.login("consumer", t.consumer.id);
    const { auth: actAsAuth } = await t.actAs();
    await t.prisma.consumerFcmToken.create({
      data: { consumerId: t.consumer.id, deviceId: "d1", token: `c-${t.consumer.id}` },
    });
    await t.prisma.sellerFcmToken.create({
      data: { sellerId: t.seller.id, deviceId: "d1", token: `s-${t.seller.id}` },
    });
    const end = (kind: string, id: string) =>
      t.post(`/v1/admin/member-management/${kind}/${id}/end-logins`, t.adminAuth);

    expect((await end("consumers", t.consumer.id)).status).toBe(200);
    expect((await end("sellers", t.seller.id)).status).toBe(200);
    expect((await t.me("consumer", consumerAuth)).status).toBe(401);
    expect((await t.me("seller", t.sellerAuth)).status).toBe(401);
    expect(await t.prisma.consumerFcmToken.count()).toBe(0);
    expect(await t.prisma.sellerFcmToken.count()).toBe(0);
    // 운영자가 대신 입력하던 것은 이어진다
    expect((await t.me("seller", actAsAuth)).status).toBe(200);

    await nextSecond();
    const again = await t.login("consumer", t.consumer.id);
    expect((await t.me("consumer", again)).status).toBe(200);
    expect((await end("consumers", "nobody")).status).toBe(404);
  });

  it("관리자 로그인을 끊으면 하던 대신 입력도 끝난다. 자동화 키로는 끊지 못한다", async () => {
    const t = await build();
    const { auth: actAsAuth } = await t.actAs();
    const path = `/v1/admin/admin-management/accounts/${t.admin.id}/end-logins`;

    const { apiKey } = await t.app.get(AdminApiKeyService).create("자동화", t.admin.id);
    const byKey = await request(t.app.getHttpServer()).post(path).set(ADMIN_API_KEY_HEADER, apiKey);
    expect(byKey.status).toBe(403);
    expect((await t.me("admin", t.adminAuth)).status).toBe(200);

    expect((await t.post(path, t.adminAuth)).status).toBe(200);
    expect((await t.me("admin", t.adminAuth)).status).toBe(401);
    expect((await t.me("seller", actAsAuth)).status).toBe(401);
  });
});
