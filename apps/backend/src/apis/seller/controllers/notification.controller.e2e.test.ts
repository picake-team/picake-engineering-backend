import request from "supertest";
import { describe, expect, it } from "vitest";

import { PrismaService } from "@apps/backend/infra/database/prisma.service";
import { AUDIENCE } from "@apps/backend/modules/auth/constants/auth.constants";
import { JwtUtil } from "@apps/backend/modules/auth/utils/jwt.util";
import { getTestApp } from "@apps/backend/test/e2e/app";
import { createTestSeller, createTestStore } from "@apps/backend/test/integration/factories";

/** 사장님 알림 설정 응답의 앱 기기 수: 웹만 쓰는 사장님께 앱 받기를 안내할지 정한다(2027-01-02) */
describe("판매자 알림 설정 (e2e)", () => {
  it("앱에서 알림을 받는 내 기기 수를 같이 준다 — 다른 사장님 기기는 세지 않는다", async () => {
    const app = getTestApp();
    const server = app.getHttpServer();
    const prisma = app.get(PrismaService);
    const jwtUtil = app.get(JwtUtil);
    const signIn = async (sellerId: string) =>
      `Bearer ${await jwtUtil.generateAccessToken({ sub: sellerId, aud: AUDIENCE.SELLER })}`;

    const seller = await createTestSeller(prisma);
    const other = await createTestSeller(prisma);
    const store = await createTestStore(prisma, seller.id);
    const auth = await signIn(seller.id);
    const register = async (authorization: string, deviceId: string, token: string) =>
      request(server)
        .post("/v1/seller/fcm-tokens")
        .set("Authorization", authorization)
        .send({ deviceId, token });
    const read = async () =>
      (
        await request(server)
          .get("/v1/seller/notifications/preferences")
          .query({ storeId: store.id })
          .set("Authorization", auth)
      ).body.data;

    await register(await signIn(other.id), "other-phone", "token-other");
    expect(await read()).toMatchObject({ orderNotificationsEnabled: true, appDeviceCount: 0 });

    await register(auth, "my-phone", "token-mine");
    expect((await read()).appDeviceCount).toBe(1);

    // 설정을 바꾼 응답에도 들어 있다(웹이 이 응답으로 화면 값을 바꾼다)
    const updated = await request(server)
      .put("/v1/seller/notifications/preferences")
      .set("Authorization", auth)
      .send({ storeId: store.id, chatQuietNight: true });
    expect(updated.body.data).toMatchObject({ chatQuietNight: true, appDeviceCount: 1 });

    // 로그아웃하면(빈 토큰) 그 기기는 빠진다
    await register(auth, "my-phone", "");
    expect((await read()).appDeviceCount).toBe(0);
  });
});
