import { describe, expect, it, vi } from "vitest";

import { ReviewDeleteService } from "@apps/backend/modules/review/services/review-delete.service";
import type { UploadService } from "@apps/backend/modules/upload/upload.service";
import { OrderStatus } from "@apps/backend/modules/order/constants/order.constants";
import { getTestPrisma } from "@apps/backend/test/integration/db";
import {
  createTestConsumer,
  createTestOrder,
  createTestProduct,
  createTestSeller,
  createTestStore,
} from "@apps/backend/test/integration/factories";

describe("후기 삭제 (integration)", () => {
  it("글과 사진을 비우고 파일도 지우되, 같은 주문으로 다시 못 쓰게 줄은 남긴다(P-71)", async () => {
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
    const photo = "https://cdn.example.com/uploads/review.jpg";
    const review = await prisma.productReview.create({
      data: {
        productId: product.id,
        consumerId: consumer.id,
        orderId: order.id,
        rating: 5,
        content: "우리 아이 이름이 적힌 후기",
        imageUrls: [photo],
      },
    });
    const deleteFilesByUrl = vi.fn().mockRejectedValue(new Error("S3 느림"));
    const service = new ReviewDeleteService(prisma, {
      deleteFilesByUrl,
    } as unknown as UploadService);

    // 파일 지우기가 실패해도 후기는 지워진다
    await service.deleteMyReviewForUser(consumer.id, review.id);
    expect(deleteFilesByUrl).toHaveBeenCalledWith([photo]);
    const row = await prisma.productReview.findUniqueOrThrow({ where: { id: review.id } });
    expect(row).toMatchObject({ content: "", imageUrls: [], orderId: order.id, rating: 5 });
    expect(row.deletedAt).not.toBeNull();
    await expect(service.deleteMyReviewForUser(consumer.id, review.id)).rejects.toThrow();
  });
});
