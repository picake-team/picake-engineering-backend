import { NotFoundException } from "@nestjs/common";
import { describe, expect, it } from "vitest";

import { EnableStatus, SortBy } from "@apps/backend/modules/product/constants/product.constants";
import type { GetProductsRequestDto } from "@apps/backend/modules/product/dto/product-list.dto";
import { ProductDetailService } from "@apps/backend/modules/product/services/product-detail.service";
import { ProductListService } from "@apps/backend/modules/product/services/product-list.service";
import type { LikeProductDetailService } from "@apps/backend/modules/like/services/like-product-detail.service";
import {
  DEMO_STORE_BUSINESS_NO,
  StoreSortBy,
} from "@apps/backend/modules/store/constants/store.constants";
import { StoreListService } from "@apps/backend/modules/store/services/store-list.service";
import { FeedDetailService } from "@apps/backend/modules/feed/services/feed-detail.service";
import { FeedListService } from "@apps/backend/modules/feed/services/feed-list.service";
import { LikeUserListService } from "@apps/backend/modules/like/services/like-user-list.service";
import { ReviewListService } from "@apps/backend/modules/review/services/review-list.service";
import { RecentViewService } from "@apps/backend/modules/recent-view/recent-view.service";
import { getTestPrisma } from "@apps/backend/test/integration/db";
import {
  createTestConsumer,
  createTestProduct,
  createTestSeller,
  createTestStore,
} from "@apps/backend/test/integration/factories";

/**
 * 정지·탈퇴한 사장님(`isActive: false`) 가게는 손님 목록·검색·지도·지역별 수에서 빠지고,
 * 링크로 연 정지 가게 상품 상세는 판매중지로 보인다(11-15 운영자: 정지한 사장님 가게에 예약이 들어오던 것). 저장한 상품·최근 본 상품·
 * 가게를 정해 연 상품 칸·채팅 상품 카드도 같다(12-23).
 * 예약 만들기가 막히는 것은 order-create.service.integration.test.ts.
 */
describe("정지·탈퇴한 사장님 가게 (integration)", () => {
  async function setup() {
    const prisma = getTestPrisma();
    const activeSeller = await createTestSeller(prisma);
    const activeStore = await createTestStore(prisma, activeSeller.id, { name: "보통 가게" });
    const activeProduct = await createTestProduct(prisma, activeStore.id, { name: "딸기 케이크" });
    const suspendedSeller = await createTestSeller(prisma, { isActive: false });
    const suspendedStore = await createTestStore(prisma, suspendedSeller.id, {
      name: "정지 가게",
    });
    const suspendedProduct = await createTestProduct(prisma, suspendedStore.id, {
      name: "딸기 생크림 케이크",
    });
    return { prisma, activeStore, activeProduct, suspendedStore, suspendedProduct };
  }

  it("손님 스토어·상품 목록(검색·정렬 SQL·지역별 수)에서 빠진다", async () => {
    const { prisma, activeStore, activeProduct } = await setup();

    const storeList = new StoreListService(prisma, {} as any);
    const listed = await storeList.getStoresForUser({ page: 1, limit: 20 } as any);
    expect(listed.data.map((store) => store.id)).toEqual([activeStore.id]);
    const searched = await storeList.getStoresForUser({
      page: 1,
      limit: 20,
      search: "정지",
    } as any);
    expect(searched.data).toHaveLength(0);
    const ratingSorted = await storeList.getStoresForUser({
      page: 1,
      limit: 20,
      sortBy: StoreSortBy.RATING_AVG,
    } as any);
    expect(ratingSorted.data.map((store) => store.id)).toEqual([activeStore.id]);

    const productList = new ProductListService(prisma);
    const query = (extra: Partial<GetProductsRequestDto>) =>
      productList.getProductsForUser({ page: 1, limit: 20, ...extra } as GetProductsRequestDto);
    const latest = await query({ sortBy: SortBy.LATEST });
    expect(latest.data.map((product) => product.id)).toEqual([activeProduct.id]);
    expect(latest.meta.totalItems).toBe(1);
    const bySearch = await query({ search: "딸기" });
    expect(bySearch.data.map((product) => product.id)).toEqual([activeProduct.id]);
    // 후기 정렬은 SQL로 거른다
    const byRating = await query({ sortBy: SortBy.RATING_AVG });
    expect(byRating.data.map((product) => product.id)).toEqual([activeProduct.id]);

    const regionCounts = await storeList.getRegionCounts();
    const nationwide = regionCounts.find((group) => group.depth1.label === "전국")!;
    expect(nationwide.depth1.storeCount).toBe(1);
  });

  it("링크로 연 상품 상세는 판매중지로 보이고, 보통 가게 상품은 그대로다", async () => {
    const { prisma, activeProduct, suspendedProduct } = await setup();
    const detail = new ProductDetailService(prisma, {} as LikeProductDetailService);

    const suspended = await detail.getProductDetailForUser(suspendedProduct.id);
    expect(suspended.salesStatus).toBe(EnableStatus.DISABLE);
    const active = await detail.getProductDetailForUser(activeProduct.id);
    expect(active.salesStatus).toBe(EnableStatus.ENABLE);
  });

  it("저장한 상품·최근 본 상품·가게를 정해 연 상품 칸도 상세처럼 판매중지로 보인다(12-23 — 전에는 판매 중으로 보이다 상세에서야 판매중지)", async () => {
    const { prisma, activeStore, activeProduct, suspendedStore, suspendedProduct } = await setup();
    const withdrawnSeller = await createTestSeller(prisma, {
      isActive: false,
      withdrawnAt: new Date(),
    });
    const withdrawnStore = await createTestStore(prisma, withdrawnSeller.id, { name: "탈퇴 가게" });
    const withdrawnProduct = await createTestProduct(prisma, withdrawnStore.id, {
      name: "초코 케이크",
    });
    const consumer = await createTestConsumer(prisma);
    const viewedAt = new Date("2026-12-23T03:00:00.000Z");
    for (const product of [activeProduct, suspendedProduct, withdrawnProduct]) {
      await prisma.productLike.create({ data: { consumerId: consumer.id, productId: product.id } });
      await prisma.productRecentView.create({
        data: { consumerId: consumer.id, productId: product.id, viewedAt },
      });
    }
    const statusById = (items: { id: string; salesStatus: EnableStatus }[]) =>
      Object.fromEntries(items.map((item) => [item.id, item.salesStatus]));
    const expected = {
      [activeProduct.id]: EnableStatus.ENABLE,
      [suspendedProduct.id]: EnableStatus.DISABLE,
      [withdrawnProduct.id]: EnableStatus.DISABLE,
    };

    const liked = await new LikeUserListService(prisma).getMyProductLikesForUser(consumer.id, {
      page: 1,
      limit: 20,
    } as GetProductsRequestDto);
    expect(statusById(liked.data)).toEqual(expected);

    const recent = await new RecentViewService(prisma).getRecentViewedProductsForUser(consumer.id, {
      page: 1,
      limit: 20,
    } as any);
    expect(statusById(recent.data)).toEqual(expected);
    // 화면이 본 날로 묶도록 본 시각을 같이 준다(전에는 상품을 고친 날로 묶였다)
    expect(recent.data.map((item) => item.viewedAt.toISOString())).toEqual([
      viewedAt.toISOString(),
      viewedAt.toISOString(),
      viewedAt.toISOString(),
    ]);

    const productList = new ProductListService(prisma);
    const ofStore = (storeId: string) =>
      productList.getProductsForUser({ page: 1, limit: 20, storeId } as GetProductsRequestDto);
    expect((await ofStore(suspendedStore.id)).data.map((p) => p.salesStatus)).toEqual([
      EnableStatus.DISABLE,
    ]);
    expect((await ofStore(activeStore.id)).data.map((p) => p.salesStatus)).toEqual([
      EnableStatus.ENABLE,
    ]);
  });
});

/**
 * 손님이 가게 주소(링크)로 열 때: 탈퇴한 사장님 가게와 예시 스토어는 없는 가게, 정지한 사장님 가게는 지금처럼 열린다
 * (12-22 운영자 — 정지는 풀릴 수 있어서). 가게 화면·피드·가게 후기·좋아요한 가게 목록이 같은 조건을 쓴다.
 * 손님 응답에는 상세 주소(동·호수)와 사장님 id를 싣지 않는다(예약한 뒤 주문 화면에서 봄).
 */
describe("탈퇴한 사장님 가게·예시 스토어를 주소로 열 때 (integration)", () => {
  async function setup() {
    const prisma = getTestPrisma();
    const withdrawnSeller = await createTestSeller(prisma, {
      isActive: false,
      withdrawnAt: new Date(),
    });
    const withdrawnStore = await createTestStore(prisma, withdrawnSeller.id, { name: "탈퇴 가게" });
    const suspendedSeller = await createTestSeller(prisma, { isActive: false });
    const suspendedStore = await createTestStore(prisma, suspendedSeller.id, { name: "정지 가게" });
    const demoSeller = await createTestSeller(prisma);
    const demoStore = await createTestStore(prisma, demoSeller.id, {
      name: "예시 스토어",
      businessNo: DEMO_STORE_BUSINESS_NO,
    });
    return { prisma, withdrawnSeller, withdrawnStore, suspendedStore, demoStore };
  }

  it("가게 화면·피드·가게 후기는 탈퇴한 사장님 가게와 예시 스토어를 찾지 못하고, 정지한 가게는 연다", async () => {
    const { prisma, withdrawnStore, suspendedStore, demoStore } = await setup();
    const storeList = new StoreListService(prisma, {} as any);
    const feedList = new FeedListService(prisma);
    const feedDetail = new FeedDetailService(prisma);
    const reviewList = new ReviewListService(prisma);

    for (const hidden of [withdrawnStore, demoStore]) {
      await expect(storeList.getStoreByIdForUser(hidden.id)).rejects.toThrow(NotFoundException);
      await expect(
        feedList.getFeedsByStoreIdForUser(hidden.id, { page: 1, limit: 20 } as any),
      ).rejects.toThrow(NotFoundException);
      const feed = await prisma.storeFeed.create({
        data: { storeId: hidden.id, title: "12월 예약", content: "크리스마스 예약 받아요" },
      });
      await expect(feedDetail.getFeedByIdForUser(feed.id, hidden.id)).rejects.toThrow(
        NotFoundException,
      );
      await expect(
        reviewList.getStoreReviewsForUser(hidden.id, { page: 1, limit: 20 } as any),
      ).rejects.toThrow(NotFoundException);
    }

    const suspended = await storeList.getStoreByIdForUser(suspendedStore.id);
    expect(suspended.id).toBe(suspendedStore.id);
    // 화면은 이 값으로 견적 입구를 감추고 "지금은 예약을 받지 않는 가게"라고 알린다
    expect(suspended.acceptsReservations).toBe(false);
    const suspendedFeeds = await feedList.getFeedsByStoreIdForUser(suspendedStore.id, {
      page: 1,
      limit: 20,
    } as any);
    expect(suspendedFeeds.data).toEqual([]);
  });

  it("상품 상세도 탈퇴한 사장님 가게·예시 스토어 것은 없는 상품이고, 정지한 가게 것은 판매중지로 연다", async () => {
    const { prisma, withdrawnStore, suspendedStore, demoStore } = await setup();
    const detail = new ProductDetailService(prisma, {} as LikeProductDetailService);
    for (const hidden of [withdrawnStore, demoStore]) {
      const product = await createTestProduct(prisma, hidden.id);
      await expect(detail.getProductDetailForUser(product.id)).rejects.toThrow(NotFoundException);
    }
    const product = await createTestProduct(prisma, suspendedStore.id);
    const opened = await detail.getProductDetailForUser(product.id);
    expect(opened.salesStatus).toBe(EnableStatus.DISABLE);
  });

  it("좋아요한 가게 목록에서 탈퇴한 사장님 가게와 예시 스토어를 뺀다", async () => {
    const { prisma, withdrawnStore, suspendedStore, demoStore } = await setup();
    const consumer = await createTestConsumer(prisma);
    for (const store of [withdrawnStore, suspendedStore, demoStore]) {
      await prisma.storeLike.create({ data: { consumerId: consumer.id, storeId: store.id } });
    }

    const likes = await new LikeUserListService(prisma).getMyStoreLikesForUser(consumer.id, {
      page: 1,
      limit: 20,
    } as any);

    expect(likes.data.map((store) => store.id)).toEqual([suspendedStore.id]);
    expect(likes.meta.totalItems).toBe(1);
  });

  it("손님 응답에는 상세 주소와 사장님 id가 없고, 사장님 본인 응답에는 있다", async () => {
    const prisma = getTestPrisma();
    const seller = await createTestSeller(prisma);
    const store = await createTestStore(prisma, seller.id, {
      roadAddress: "서울 마포구 양화로 1",
      detailAddress: "2층 201호",
    });
    const product = await createTestProduct(prisma, store.id);
    const storeList = new StoreListService(prisma, {
      isStoreLiked: async () => false,
    } as any);

    const forUser = await storeList.getStoreByIdForUser(store.id);
    expect(forUser).not.toHaveProperty("detailAddress");
    expect(forUser).not.toHaveProperty("userId");
    expect(forUser.acceptsReservations).toBe(true);
    const listed = await storeList.getStoresForUser({ page: 1, limit: 20 } as any);
    expect(listed.data[0]).not.toHaveProperty("detailAddress");

    const forSeller = await storeList.getStoreByIdForSeller(store.id, {
      sub: seller.id,
      aud: "seller",
    } as any);
    expect(forSeller.detailAddress).toBe("2층 201호");
    expect(forSeller.userId).toBe(seller.id);

    const productDetail = new ProductDetailService(prisma, {} as LikeProductDetailService);
    const productForUser = await productDetail.getProductDetailForUser(product.id);
    expect(productForUser).not.toHaveProperty("pickupDetailAddress");
    expect(productForUser.pickupRoadAddress).toBe("서울 마포구 양화로 1");
    const productList = new ProductListService(prisma);
    const productsForUser = await productList.getProductsForUser({
      page: 1,
      limit: 20,
    } as GetProductsRequestDto);
    expect(productsForUser.data[0]).not.toHaveProperty("pickupDetailAddress");
  });
});
