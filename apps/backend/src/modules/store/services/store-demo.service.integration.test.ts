import { BadRequestException } from "@nestjs/common";
import { describe, expect, it, vi } from "vitest";

import {
  OrderStatus,
  SellerVerificationStatus,
} from "@apps/backend/infra/database/prisma/generated/client";
import { AUDIENCE } from "@apps/backend/modules/auth/constants/auth.constants";
import { AuthWithdrawService } from "@apps/backend/modules/auth/services/auth-withdraw.service";
import { SortBy } from "@apps/backend/modules/product/constants/product.constants";
import type { GetProductsRequestDto } from "@apps/backend/modules/product/dto/product-list.dto";
import { ProductListService } from "@apps/backend/modules/product/services/product-list.service";
import { DEMO_STORE_BUSINESS_NO } from "@apps/backend/modules/store/constants/store.constants";
import { StoreDemoService } from "@apps/backend/modules/store/services/store-demo.service";
import { StoreListService } from "@apps/backend/modules/store/services/store-list.service";
import { removeDemoStores } from "@apps/backend/modules/store/utils/store-demo.util";
import { getTestPrisma } from "@apps/backend/test/integration/db";
import {
  createTestProduct,
  createTestSeller,
  createTestStore,
} from "@apps/backend/test/integration/factories";

/**
 * 예시 스토어(가입한 사장님이 스토어를 만들기 전에 먼저 둘러보는 가게, 2026-12-17)를 실제 Postgres로 확인한다.
 * - 열면 예시 상품 2개(사진 있음)·상태별 예시 주문 8건·예시 대화 하나가 생기고, 사장님은 사업자 확인 전 그대로다.
 * - 다시 열어도(두 번 눌러도) 하나만 있다. 실제 스토어가 있으면 열 수 없다.
 * - 손님 스토어·상품 목록에는 보이지 않는다.
 * - 실제 스토어를 만들면 지워지고, 사장님이 올린 상품·직접 적은 주문·피드는 새 스토어로 옮긴다.
 * - 예시 주문이 진행 중이어도 탈퇴를 막지 않고, 탈퇴하면 지운다.
 */
describe("StoreDemoService (integration)", () => {
  async function demoData(sellerId: string) {
    const prisma = getTestPrisma();
    const stores = await prisma.store.findMany({
      where: { sellerId, businessNo: DEMO_STORE_BUSINESS_NO },
    });
    const ids = stores.map((store) => store.id);
    const [products, orders, shops] = await Promise.all([
      prisma.product.findMany({ where: { storeId: { in: ids } } }),
      prisma.order.findMany({ where: { storeId: { in: ids } } }),
      prisma.shop.findMany({
        where: { storeId: { in: ids } },
        include: { threads: { include: { messages: true } } },
      }),
    ]);
    return { stores, products, orders, shops };
  }

  it("열면 예시 상품·상태별 예시 주문·예시 대화가 있는 예시 스토어를 만들고, 사장님은 사업자 확인 전 그대로다", async () => {
    const prisma = getTestPrisma();
    const seller = await createTestSeller(prisma);
    const service = new StoreDemoService(prisma);

    const { id } = await service.openForSeller(seller.id);

    const { stores, products, orders, shops } = await demoData(seller.id);
    expect(stores.map((store) => store.id)).toEqual([id]);
    expect(stores[0]!.name).toBe("예시 스토어");
    expect(products).toHaveLength(2);
    for (const product of products) {
      expect(product.images[0]).toMatch(/^https:\/\/picakes\.com\/images\/designs\/.+\.jpg$/);
    }
    expect(orders).toHaveLength(8);
    expect(new Set(orders.map((order) => order.orderStatus))).toEqual(
      new Set([
        OrderStatus.RESERVATION_REQUESTED,
        OrderStatus.PAYMENT_PENDING,
        OrderStatus.PAYMENT_COMPLETED,
        OrderStatus.CONFIRMED,
        OrderStatus.PICKUP_PENDING,
        OrderStatus.CANCEL_REFUND_PENDING,
        OrderStatus.PICKUP_COMPLETED,
        OrderStatus.CANCEL_COMPLETED,
      ]),
    );
    // 매일 브리핑이 예시 주문을 알아보는 번호 모양(ORD-날짜-R두자리…)
    for (const order of orders) expect(order.orderNumber).toMatch(/^ORD-\d{8}-R\d{2}[0-9A-F]{5}$/);
    // 예시 주문 사진은 상품 사진을 그대로 쓴다
    expect(orders.every((order) => order.productImages.length === 1)).toBe(true);
    expect(shops).toHaveLength(1);
    expect(shops[0]!.threads).toHaveLength(1);
    expect(shops[0]!.threads[0]!.messages).toHaveLength(3);
    expect(shops[0]!.threads[0]!.lastMessageSender).toBe("CONSUMER");
    // 통계 "손님" 탭이 비지 않게 예시 방문도 만든다. 예약을 보낸 손님 수는 예시 주문 수와 같다(기획 I-119)
    expect(await prisma.storeVisit.count({ where: { storeId: id, kind: "REQUEST_SENT" } })).toBe(8);

    const after = await prisma.seller.findUnique({ where: { id: seller.id } });
    expect(after!.sellerVerificationStatus).toBe(SellerVerificationStatus.REGISTERED);
  });

  it("두 번 열어도(동시에 눌러도) 예시 스토어는 하나다", async () => {
    const prisma = getTestPrisma();
    const seller = await createTestSeller(prisma);
    const service = new StoreDemoService(prisma);

    const [a, b] = await Promise.all([
      service.openForSeller(seller.id),
      service.openForSeller(seller.id),
    ]);
    const c = await service.openForSeller(seller.id);

    expect(a.id).toBe(b.id);
    expect(c.id).toBe(a.id);
    const { stores, orders } = await demoData(seller.id);
    expect(stores).toHaveLength(1);
    expect(orders).toHaveLength(8);
  });

  it("두 사장님이 같은 날 열어도 예시 주문 번호가 겹치지 않는다", async () => {
    const prisma = getTestPrisma();
    const service = new StoreDemoService(prisma);
    for (let i = 0; i < 5; i += 1) {
      const seller = await createTestSeller(prisma);
      await service.openForSeller(seller.id);
    }
    expect(await prisma.order.count()).toBe(40);
  });

  it("실제 스토어가 있는 사장님은 예시 스토어를 열 수 없다", async () => {
    const prisma = getTestPrisma();
    const seller = await createTestSeller(prisma);
    await createTestStore(prisma, seller.id);

    await expect(new StoreDemoService(prisma).openForSeller(seller.id)).rejects.toThrow(
      BadRequestException,
    );
    expect((await demoData(seller.id)).stores).toHaveLength(0);
  });

  it("손님 스토어·상품 목록(검색·정렬 SQL 포함)에는 예시 스토어가 보이지 않는다", async () => {
    const prisma = getTestPrisma();
    const seller = await createTestSeller(prisma);
    await new StoreDemoService(prisma).openForSeller(seller.id);

    const normalSeller = await createTestSeller(prisma);
    const normalStore = await createTestStore(prisma, normalSeller.id, { name: "보통 가게" });
    const normalProduct = await createTestProduct(prisma, normalStore.id, { name: "딸기 케이크" });

    const storeList = new StoreListService(prisma, {} as any);
    const listed = await storeList.getStoresForUser({ page: 1, limit: 20 } as any);
    expect(listed.data.map((store) => store.id)).toEqual([normalStore.id]);
    const searched = await storeList.getStoresForUser({
      page: 1,
      limit: 20,
      search: "예시",
    } as any);
    expect(searched.data).toHaveLength(0);

    const productList = new ProductListService(prisma);
    const query = (extra: Partial<GetProductsRequestDto>) =>
      productList.getProductsForUser({ page: 1, limit: 20, ...extra } as GetProductsRequestDto);
    expect((await query({ sortBy: SortBy.LATEST })).data.map((p) => p.id)).toEqual([
      normalProduct.id,
    ]);
    expect((await query({ search: "딸기" })).data.map((p) => p.id)).toEqual([normalProduct.id]);
    expect((await query({ sortBy: SortBy.RATING_AVG })).data.map((p) => p.id)).toEqual([
      normalProduct.id,
    ]);
  });

  it("실제 스토어를 만들면 예시 스토어를 지우고, 사장님이 올린 상품·직접 적은 주문·피드는 새 스토어로 옮긴다", async () => {
    const prisma = getTestPrisma();
    const seller = await createTestSeller(prisma);
    const { id: demoId } = await new StoreDemoService(prisma).openForSeller(seller.id);
    const own = await createTestProduct(prisma, demoId, { name: "내 케이크" });
    const manual = await prisma.manualOrder.create({
      data: { storeId: demoId, pickupDate: "2026-12-24", cakeName: "생크림 1호", source: "KAKAO" },
    });
    const feed = await prisma.storeFeed.create({
      data: { storeId: demoId, title: "12월 예약", content: "크리스마스 예약 받아요" },
    });
    await prisma.userNotification.create({
      data: {
        sellerId: seller.id,
        appSurface: "SELLER_WEB",
        category: "ORDER",
        title: "예시 알림",
        body: "예시",
        storeId: demoId,
      },
    });
    // 사장님이 예시 대화에 보낸 사진: 파일은 커밋 뒤 지우게 주소를 돌려받는다
    const thread = await prisma.chatThread.findFirstOrThrow({
      where: { shop: { storeId: demoId } },
    });
    const photoUrl = "https://example.com/uploads/chat/demo-photo.jpg";
    await prisma.chatMessage.create({
      data: {
        threadId: thread.id,
        clientId: "seller-photo-1",
        sender: "SHOP",
        kind: "IMAGE",
        imageUrls: [photoUrl],
      },
    });
    const real = await createTestStore(prisma, seller.id, { name: "진짜 가게" });

    const removed = await prisma.$transaction((tx) => removeDemoStores(tx, seller.id, real.id));

    expect(removed).toEqual({ ids: [demoId], chatPhotoUrls: [photoUrl] });
    expect(await prisma.store.findUnique({ where: { id: demoId } })).toBeNull();
    const moved = (await prisma.product.findUnique({ where: { id: own.id } }))!;
    expect(moved.storeId).toBe(real.id);
    // 시험 삼아 올린 상품이 새 스토어에서 바로 손님에게 보이지 않게 숨김으로 옮긴다(사장님이 켬, 12-22 운영자)
    expect(moved.visibilityStatus).toBe("DISABLE");
    expect((await prisma.manualOrder.findUnique({ where: { id: manual.id } }))!.storeId).toBe(
      real.id,
    );
    expect((await prisma.storeFeed.findUnique({ where: { id: feed.id } }))!.storeId).toBe(real.id);
    // 예시 상품·예시 주문·예시 대화·알림은 남지 않는다
    expect(await prisma.product.count({ where: { storeId: real.id } })).toBe(1);
    expect(await prisma.order.count()).toBe(0);
    expect(await prisma.shop.count()).toBe(0);
    expect(await prisma.chatThread.count()).toBe(0);
    expect(await prisma.userNotification.count({ where: { storeId: demoId } })).toBe(0);
    expect(await prisma.storeVisit.count()).toBe(0);
  });

  it("예시 스토어에서 만든 달력 내보내기 주소는 새 스토어로 옮긴다(구독한 휴대폰 달력이 끊기지 않게, 12-22 검토)", async () => {
    const prisma = getTestPrisma();
    const seller = await createTestSeller(prisma);
    const { id: demoId } = await new StoreDemoService(prisma).openForSeller(seller.id);
    await prisma.store.update({
      where: { id: demoId },
      data: {
        calendarFeedToken: "demo-feed-token-1234567890abcdef",
        calendarFeedShowCustomer: true,
      },
    });
    const real = await createTestStore(prisma, seller.id, { name: "진짜 가게" });

    await prisma.$transaction((tx) => removeDemoStores(tx, seller.id, real.id));

    const after = (await prisma.store.findUnique({ where: { id: real.id } }))!;
    expect(after.calendarFeedToken).toBe("demo-feed-token-1234567890abcdef");
    expect(after.calendarFeedShowCustomer).toBe(true);
  });

  it("예시 주문이 진행 중이어도 탈퇴를 막지 않고, 탈퇴하면 예시 스토어를 지운다", async () => {
    const prisma = getTestPrisma();
    const seller = await createTestSeller(prisma);
    const { id: demoId } = await new StoreDemoService(prisma).openForSeller(seller.id);

    const withdrawService = new AuthWithdrawService(
      prisma,
      { revokeToken: vi.fn() } as any,
      { unlink: vi.fn() } as any,
      { revoke: vi.fn() } as any,
      { deleteAllForConsumer: vi.fn() } as any,
      { deleteAllForConsumer: vi.fn() } as any,
      { deleteAllForSeller: vi.fn().mockResolvedValue({ orders: 0, photos: 0 }) } as any,
      { deleteFilesByUrl: vi.fn().mockResolvedValue(0) } as any,
    );
    await withdrawService.withdraw(AUDIENCE.SELLER, seller.id, "둘러보기만 함");

    expect((await prisma.seller.findUnique({ where: { id: seller.id } }))!.isActive).toBe(false);
    expect(await prisma.store.findUnique({ where: { id: demoId } })).toBeNull();
    expect(await prisma.order.count()).toBe(0);
  });
  it("예시 스토어 열기와 스토어 만들기가 동시에 와도(두 기기) 예시 스토어가 남지 않는다", async () => {
    const prisma = getTestPrisma();
    for (let round = 0; round < 5; round++) {
      const seller = await createTestSeller(prisma);
      await Promise.allSettled([
        new StoreDemoService(prisma).openForSeller(seller.id),
        // 스토어 만들기와 같은 순서: 새 스토어를 만든 뒤 같은 트랜잭션에서 예시 스토어를 지운다
        prisma.$transaction(async (tx) => {
          const real = await createTestStore(tx as any, seller.id, { name: "진짜 가게" });
          await removeDemoStores(tx, seller.id, real.id);
        }),
      ]);
      const stores = await prisma.store.findMany({
        where: { sellerId: seller.id },
        select: { businessNo: true },
      });
      expect(stores.filter((store) => store.businessNo === DEMO_STORE_BUSINESS_NO)).toHaveLength(0);
      expect(stores).toHaveLength(1);
    }
  });
});
