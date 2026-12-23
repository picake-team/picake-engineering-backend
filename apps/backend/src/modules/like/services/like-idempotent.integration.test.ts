import { describe, expect, it } from "vitest";

import { LikeProductCreateService } from "@apps/backend/modules/like/services/like-product-create.service";
import { LikeProductDeleteService } from "@apps/backend/modules/like/services/like-product-delete.service";
import { LikeStoreCreateService } from "@apps/backend/modules/like/services/like-store-create.service";
import { LikeStoreDeleteService } from "@apps/backend/modules/like/services/like-store-delete.service";
import { getTestPrisma } from "@apps/backend/test/integration/db";
import {
  createTestConsumer,
  createTestProduct,
  createTestSeller,
  createTestStore,
} from "@apps/backend/test/integration/factories";

/** 응답을 한 번 놓친 손님이 하트를 다시 눌러도 실패로 보이지 않게(12-23 검토 — 누를 때마다 "이미 좋아요한 상품이에요") */
describe("하트를 두 번 켜고 두 번 끄기 (integration)", () => {
  it("상품·스토어 모두 성공으로 끝나고 좋아요 수는 한 번만 바뀐다", async () => {
    const prisma = getTestPrisma();
    const seller = await createTestSeller(prisma);
    const store = await createTestStore(prisma, seller.id);
    const product = await createTestProduct(prisma, store.id);
    const consumer = await createTestConsumer(prisma);
    const count = async () => ({
      product: (await prisma.product.findUniqueOrThrow({ where: { id: product.id } })).likeCount,
      store: (await prisma.store.findUniqueOrThrow({ where: { id: store.id } })).likeCount,
    });

    for (let i = 0; i < 2; i++) {
      await new LikeProductCreateService(prisma).addProductLikeForUser(consumer.id, product.id);
      await new LikeStoreCreateService(prisma).addStoreLikeForUser(consumer.id, store.id);
      expect(await count()).toEqual({ product: 1, store: 1 });
    }
    for (let i = 0; i < 2; i++) {
      await new LikeProductDeleteService(prisma).removeProductLikeForUser(consumer.id, product.id);
      await new LikeStoreDeleteService(prisma).removeStoreLikeForUser(consumer.id, store.id);
      expect(await count()).toEqual({ product: 0, store: 0 });
    }
  });
});
