import request from "supertest";
import { describe, expect, it } from "vitest";

import { PrismaService } from "@apps/backend/infra/database/prisma.service";
import { getTestApp } from "@apps/backend/test/e2e/app";
import {
  createTestProduct,
  createTestSeller,
  createTestStore,
} from "@apps/backend/test/integration/factories";

/**
 * 응답 줄이기(gzip·br). 상품 20개 목록이 54KB 그대로 나가던 것(2026-12-23 전체 검토 11바퀴).
 * 앞의 nginx는 JSON을 줄이지 않으므로 앱이 줄여야 한다
 */
describe("응답 줄이기", () => {
  const LIST = "/v1/consumer/products?page=1&limit=20&sortBy=popular";

  async function seedProducts(count: number) {
    const prisma = getTestApp().get(PrismaService);
    const seller = await createTestSeller(prisma);
    const store = await createTestStore(prisma, seller.id);
    for (let i = 0; i < count; i++) await createTestProduct(prisma, store.id);
  }

  it.each(["gzip", "br"])("큰 응답은 %s로 줄여 보내고 내용은 그대로다", async (encoding) => {
    await seedProducts(8);
    const server = getTestApp().getHttpServer();
    const plain = await request(server).get(LIST).set("Accept-Encoding", "identity").expect(200);
    const packed = await request(server).get(LIST).set("Accept-Encoding", encoding).expect(200);

    expect(plain.headers["content-encoding"]).toBeUndefined();
    expect(packed.headers["content-encoding"]).toBe(encoding);
    expect(packed.headers.vary).toMatch(/Accept-Encoding/i);
    expect(packed.body.data.data).toHaveLength(8);
    expect(packed.body.data).toEqual(plain.body.data);
  });

  it("작은 응답은 줄이지 않는다", async () => {
    const res = await request(getTestApp().getHttpServer())
      .get("/v1/consumer/products/none")
      .set("Accept-Encoding", "gzip");
    expect(res.headers["content-encoding"]).toBeUndefined();
  });
});
