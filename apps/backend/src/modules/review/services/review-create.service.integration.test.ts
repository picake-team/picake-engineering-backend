import { ConflictException } from "@nestjs/common";
import { describe, expect, it } from "vitest";

import { OrderStatus } from "@apps/backend/modules/order/constants/order.constants";
import { ReviewCreateService } from "@apps/backend/modules/review/services/review-create.service";
import { getTestPrisma } from "@apps/backend/test/integration/db";
import {
  createTestConsumer,
  createTestOrder,
  createTestProduct,
  createTestSeller,
  createTestStore,
} from "@apps/backend/test/integration/factories";

describe("후기 쓰기 (integration)", () => {
  it("같은 주문에 동시에 여러 번 보내도 후기는 하나고 나머지는 '이미 작성'(409) — 전에는 500(12-23 검토)", async () => {
    const prisma = getTestPrisma();
    const seller = await createTestSeller(prisma);
    const store = await createTestStore(prisma, seller.id);
    const product = await createTestProduct(prisma, store.id);
    const consumer = await createTestConsumer(prisma);
    const order = await createTestOrder(
      prisma,
      { consumerId: consumer.id, productId: product.id, storeId: store.id },
      { orderStatus: OrderStatus.PICKUP_COMPLETED },
    );
    const service = new ReviewCreateService(prisma);
    const results = await Promise.allSettled(
      Array.from({ length: 5 }, () =>
        service.createMyReviewFromOrder(consumer.id, {
          orderId: order.id,
          rating: 4.5,
          content: "맛있어요",
          imageUrls: [],
        }),
      ),
    );
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    for (const r of results) {
      if (r.status === "rejected") expect(r.reason).toBeInstanceOf(ConflictException);
    }
    expect(await prisma.productReview.count({ where: { orderId: order.id } })).toBe(1);
  });
});
