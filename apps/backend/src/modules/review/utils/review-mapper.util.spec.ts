import { afterEach, describe, expect, it, vi } from "vitest";
import { mockDeep } from "vitest-mock-extended";

import { PrismaService } from "@apps/backend/infra/database/prisma.service";
import { OrderMapperUtil } from "@apps/backend/modules/order/utils/order-mapper.util";
import { ReviewSortBy } from "@apps/backend/modules/review/constants/review.constants";
import { ReviewListService } from "@apps/backend/modules/review/services/review-list.service";
import { ReviewMapperUtil } from "@apps/backend/modules/review/utils/review-mapper.util";

/** 주문에 붙은 개인정보(공개 후기에 나가면 안 되는 값) */
const order = {
  id: "order-1",
  reservationContactName: "김예약",
  reservationPhone: "01012345678",
  depositorName: "김입금",
  refundBankAccountNumber: "1002123456789",
  productName: "주문 때 상품명",
  totalPrice: 30000,
  productImages: ["https://cdn.example.com/order.jpg"],
  orderItems: [
    {
      sizeDisplayName: "1호",
      selectedOptions: [
        { type: "SINGLE_SELECT", name: "맛", choices: [{ label: "바닐라", price: 2000 }] },
        { type: "TEXT", name: "레터링", text: "지수야 생일 축하해" },
        { type: "IMAGE", name: "참고", imageUrls: ["https://cdn.example.com/mine.jpg"] },
      ],
    },
    { sizeDisplayName: null, selectedOptions: [] },
  ],
};

const review = {
  id: "review-1",
  productId: "product-1",
  consumerId: "consumer-1",
  orderId: "order-1",
  rating: 5,
  content: "맛있어요",
  imageUrls: [],
  createdAt: new Date("2026-11-16T03:00:00Z"),
  updatedAt: new Date("2026-11-16T03:00:00Z"),
  consumer: { nickname: "닉네임", profileImageUrl: null },
  product: {
    storeId: "store-1",
    store: { name: "가게" },
    name: "지금 상품명",
    salePrice: 32000,
    images: [],
  },
  order,
};

describe("후기 응답 — 공개 후기에는 주문(예약자 개인정보)을 싣지 않는다(11-16 검토)", () => {
  afterEach(() => vi.restoreAllMocks());

  it("공개 후기 변환은 주문이 읽혀 있어도 order를 null로 돌려준다", () => {
    const res = ReviewMapperUtil.mapToReviewResponse(review as never);

    expect(res.order).toBeNull();
    // 쓴 손님의 회원 ID·주문 ID도 공개 후기에는 싣지 않는다(12-22 검토 — 닉네임·프로필 사진만)
    expect(res).not.toHaveProperty("userId");
    expect(res).not.toHaveProperty("orderId");
    const json = JSON.stringify(res);
    for (const secret of ["01012345678", "김예약", "김입금", "1002123456789", "consumer-1"]) {
      expect(json).not.toContain(secret);
    }
  });

  // 12-23 검토: 상품·가게 화면의 후기에 늘 같은 가짜 상품("해피퍼피 생일케이크 35,000원")이 보였다 — 화면에 줄 값이 없었다
  it("공개 후기에는 상품 이름·사진과 고른 옵션만 싣는다(손님이 쓴 글·올린 사진·금액 없이)", () => {
    const res = ReviewMapperUtil.mapToReviewResponse(review as never);
    expect(res).toMatchObject({
      productName: "지금 상품명",
      productImageUrl: null,
      orderOptions: ["1호 / 바닐라"],
    });
    const json = JSON.stringify(res);
    for (const mine of ["지수야", "mine.jpg", "order.jpg", "30000", "2000"]) {
      expect(json).not.toContain(mine);
    }
  });

  it("내 후기 변환은 본인 주문을 그대로 붙인다(마이페이지 후기 화면이 주문 옵션을 씀)", () => {
    const mapped = { id: "order-1", mapped: true };
    const spy = vi.spyOn(OrderMapperUtil, "mapToOrderResponse").mockReturnValue(mapped as never);

    const res = ReviewMapperUtil.mapToMyReviewResponse(review as never);

    expect(spy).toHaveBeenCalledWith(order);
    expect(res.order).toBe(mapped);
    expect(res.productName).toBe("주문 때 상품명");
    expect(res.userId).toBe("consumer-1");
    expect(res.orderId).toBe("order-1");
  });

  it("공개 후기 목록 쿼리는 주문에서 고른 옵션만 읽는다(개인정보 칸은 읽지 않는다)", async () => {
    const prisma = mockDeep<PrismaService>();
    prisma.product.findUnique.mockResolvedValue({ id: "product-1" } as never);
    prisma.store.findFirst.mockResolvedValue({ id: "store-1" } as never);
    prisma.productReview.count.mockResolvedValue(0);
    prisma.productReview.findMany.mockResolvedValue([]);
    const service = new ReviewListService(prisma);

    await service.getProductReviewsForUser("product-1", {
      page: 1,
      limit: 10,
      sortBy: ReviewSortBy.LATEST,
    });
    await service.getStoreReviewsForUser("store-1", {
      page: 1,
      limit: 10,
      sortBy: ReviewSortBy.LATEST,
    });

    for (const [args] of prisma.productReview.findMany.mock.calls) {
      expect((args?.include as { order?: unknown }).order).toEqual({
        select: {
          orderItems: {
            select: { sizeDisplayName: true, selectedOptions: true },
            orderBy: { id: "asc" },
          },
        },
      });
    }
    expect(prisma.productReview.findMany).toHaveBeenCalledTimes(2);
  });
});
