import request from "supertest";
import { describe, expect, it } from "vitest";

import { PrismaService } from "@apps/backend/infra/database/prisma.service";
import { AUDIENCE } from "@apps/backend/modules/auth/constants/auth.constants";
import { JwtUtil } from "@apps/backend/modules/auth/utils/jwt.util";
import { getTestApp } from "@apps/backend/test/e2e/app";
import {
  createTestProduct,
  createTestSeller,
  createTestStore,
} from "@apps/backend/test/integration/factories";

/** 환불·취소 규정이 사장님 저장부터 손님 화면 응답까지 적은 그대로 가는지(글 한 칸은 2027-01-02) */
describe("스토어 수정 — 환불·취소 규정 (e2e)", () => {
  const CARD = {
    rules: [
      { daysBeforePickup: 3, refundDescription: "이날까지 취소하면 전액 환불" },
      { daysBeforePickup: 1, refundDescription: "이날부터는 제작을 시작해 환불이 어려워요" },
    ],
  };

  async function setup() {
    const app = getTestApp();
    const server = app.getHttpServer();
    const prisma = app.get(PrismaService);
    const seller = await createTestSeller(prisma);
    const store = await createTestStore(prisma, seller.id);
    const product = await createTestProduct(prisma, store.id);
    const token = await app
      .get(JwtUtil)
      .generateAccessToken({ sub: seller.id, aud: AUDIENCE.SELLER });
    const auth = `Bearer ${token}`;

    const save = (refundCancellationPolicy: unknown) =>
      request(server).put(`/v1/seller/store/${store.id}`).set("Authorization", auth).send({
        name: "구름 케이크",
        phoneNumber: "0212345678",
        bankName: "KAKAO_BANK",
        bankAccountNumber: "3333012345678",
        accountHolderName: "김구름",
        address: "서울특별시 마포구 서교동 1",
        roadAddress: "서울특별시 마포구 와우산로 1",
        detailAddress: "101호",
        zonecode: "04000",
        latitude: 37.55,
        longitude: 126.92,
        refundCancellationPolicy,
      });
    /** 사장님 스토어 · 손님 가게 · 손님 상품 응답의 규정 */
    const readAll = async () => {
      const mine = await request(server)
        .get(`/v1/seller/store/${store.id}`)
        .set("Authorization", auth);
      const shop = await request(server).get(`/v1/consumer/store/${store.id}`);
      const cake = await request(server).get(`/v1/consumer/products/${product.id}`);
      return [
        mine.body.data.refundCancellationPolicy,
        shop.body.data.refundCancellationPolicy,
        cake.body.data.storeRefundCancellationPolicy,
      ];
    };
    return { save, readAll };
  }

  it("글로 적으면 줄바꿈 그대로 보이고, 카드(줄)로 바꾸면 글이 남지 않는다", async () => {
    const { save, readAll } = await setup();
    const text = "픽업 7일 전까지 취소하면 전액 환불\n3일 전부터는 재료를 준비해 환불이 어려워요";

    expect((await save({ rules: [], text: `${text}\n` })).status).toBe(200);
    expect(await readAll()).toEqual(Array(3).fill({ rules: [], text }));

    expect((await save(CARD)).status).toBe(200);
    expect(await readAll()).toEqual(Array(3).fill(CARD));
  });

  it("빈 규정과 1,000자를 넘는 글은 저장하지 않고 전 규정을 둔다", async () => {
    const { save, readAll } = await setup();
    await save(CARD);
    for (const wrong of [
      { rules: [] },
      { rules: [], text: "  \n " },
      { rules: [], text: "가".repeat(1001) },
      { rules: [], text: "글", memo: "모르는 칸" },
    ]) {
      expect((await save(wrong)).status).toBe(400);
    }
    expect(await readAll()).toEqual(Array(3).fill(CARD));
  });
});
