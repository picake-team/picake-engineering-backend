import { randomBytes } from "node:crypto";
import * as bcrypt from "bcrypt";
import request from "supertest";
import { describe, expect, it } from "vitest";

import { ADMIN_API_KEY_HEADER } from "@apps/backend/modules/admin-api-key/constants/admin-api-key.constants";
import { AdminApiKeyService } from "@apps/backend/modules/admin-api-key/services/admin-api-key.service";
import { AUDIENCE } from "@apps/backend/modules/auth/constants/auth.constants";
import { JwtUtil } from "@apps/backend/modules/auth/utils/jwt.util";
import { setupActAs } from "@apps/backend/test/e2e/act-as.helper";
import { getTestApp } from "@apps/backend/test/e2e/app";
import { createTestConsumer } from "@apps/backend/test/integration/factories";

/** 관리자 접속 기록(개인정보의 안전성 확보조치 기준 제8조)을 실제 HTTP로: 누가·어디서·누구 것을·무엇을 */
describe("관리자 접속 기록 (e2e)", () => {
  async function setup() {
    const app = getTestApp();
    const t = await setupActAs(app);
    return {
      ...t,
      http: request(app.getHttpServer()),
      logs: () => t.prisma.adminAccessLog.findMany({ orderBy: { createdAt: "asc" } }),
    };
  }

  it("회원을 찾아본 요청은 본 회원까지 남기고 검색어는 남기지 않는다", async () => {
    const t = await setup();
    const consumer = await createTestConsumer(t.prisma, { name: "김손님" });
    await createTestConsumer(t.prisma, { name: "다른 손님" });

    const res = await t.http
      .get("/v1/admin/member-management/consumers")
      .query({ search: "김손님" })
      .set("Authorization", t.adminAuth);
    expect(res.status).toBe(200);
    expect(res.body.data.data.map((c: { id: string }) => c.id)).toEqual([consumer.id]);

    const [log, ...rest] = await t.logs();
    expect(rest).toEqual([]);
    expect(log).toMatchObject({
      adminId: t.admin.id,
      adminUsername: t.admin.username,
      method: "GET",
      route: "/admin/member-management/consumers",
      targetIds: [consumer.id],
      status: 200,
    });
    expect(log.ip).toContain("127.0.0.1");
    expect(JSON.stringify(log)).not.toContain("김손님");
  });

  it("고친 요청과 실패한 요청도 남긴다", async () => {
    const t = await setup();
    const consumer = await createTestConsumer(t.prisma);
    const path = "/v1/admin/member-management/consumers";
    await t.http
      .patch(`${path}/${consumer.id}/active`)
      .set("Authorization", t.adminAuth)
      .send({ isActive: false })
      .expect(200);
    await t.http
      .patch(`${path}/none/active`)
      .set("Authorization", t.adminAuth)
      .send({ isActive: false })
      .expect(404);

    expect(
      (await t.logs()).map(({ method, route, targetIds, status }) => [
        method,
        route,
        targetIds,
        status,
      ]),
    ).toEqual([
      ["PATCH", "/admin/member-management/consumers/:id/active", [consumer.id], 200],
      ["PATCH", "/admin/member-management/consumers/:id/active", ["none"], 404],
    ]);
  });

  it("관리자 API 키는 키 이름으로, 관리자 로그인은 들어온 한 번만 남긴다", async () => {
    const t = await setup();
    const { apiKey } = await getTestApp().get(AdminApiKeyService).create("매일 브리핑", t.admin.id);
    await t.http.get("/v1/admin/statistics/users").set(ADMIN_API_KEY_HEADER, apiKey).expect(200);

    const password = randomBytes(12).toString("hex");
    await t.prisma.admin.update({
      where: { id: t.admin.id },
      data: { passwordHash: await bcrypt.hash(password, 4) },
    });
    const login = await t.http
      .post("/v1/admin/auth/login")
      .send({ username: t.admin.username, password })
      .expect(200);
    const verify = (totpCode: string) =>
      t.http
        .post("/v1/admin/auth/login/totp-verify")
        .send({ totpPendingToken: login.body.data.totpPendingToken, totpCode });
    const good = t.otp();
    await verify(good === "000000" ? "111111" : "000000").expect(400);
    await verify(good).expect(200);

    expect((await t.logs()).map((l) => [l.adminUsername, l.route, l.status])).toEqual([
      ["api-key:매일 브리핑", "/admin/statistics/users", 200],
      [t.admin.username, "/admin/auth/login/totp-verify", 200],
    ]);
  });

  it("관리자 권한은 가입·승인·탈퇴까지 남아, 계정을 지운 뒤에도 언제 주고 거뒀는지 안다", async () => {
    const t = await setup();
    const { requireApproval } = await t.prisma.adminConfig.upsert({
      where: { id: "default" },
      create: { requireApproval: true },
      update: { requireApproval: true },
    });
    expect(requireApproval).toBe(true);

    const account = {
      username: `new_${randomBytes(4).toString("hex")}`,
      password: `Aa1!${randomBytes(12).toString("hex")}`,
    };
    const { body } = await t.http.post("/v1/admin/auth/register").send(account).expect(201);
    const id: string = body.data.id;
    await t.http
      .patch(`/v1/admin/admin-management/requests/${id}`)
      .set("Authorization", t.adminAuth)
      .send({ approvalStatus: "APPROVED" })
      .expect(200);
    const auth = await getTestApp()
      .get(JwtUtil)
      .generateAccessToken({ sub: id, aud: AUDIENCE.ADMIN });
    await t.http
      .post("/v1/admin/mypage/withdraw")
      .set("Authorization", `Bearer ${auth}`)
      .send({ reason: "그만둠" })
      .expect(200);

    expect(await t.prisma.admin.count({ where: { id } })).toBe(0);
    expect((await t.logs()).map((l) => [l.adminUsername, l.route, l.targetIds, l.status])).toEqual([
      [account.username, "/admin/auth/register", [], 201],
      [t.admin.username, "/admin/admin-management/requests/:id", [id], 200],
      [account.username, "/admin/mypage/withdraw", [], 200],
    ]);
  });

  it("사장님 요청은 남기지 않고, 가게 대신 입력 중 요청은 대신 입력 기록에만 남긴다", async () => {
    const t = await setup();
    const { auth, session } = await t.actAs();
    const path = `/v1/seller/store/${t.store.id}`;
    await t.http.get(path).set("Authorization", t.sellerAuth).expect(200);
    await t.http.get(path).set("Authorization", auth).expect(200);

    expect(await t.logs()).toEqual([]);
    expect(await t.prisma.adminActAsAction.count({ where: { sessionId: session.id } })).toBe(1);
  });
});
