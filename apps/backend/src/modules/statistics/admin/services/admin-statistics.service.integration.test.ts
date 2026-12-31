import { describe, expect, it } from "vitest";

import {
  REVIEW_LOGIN_ACCOUNT_PHONE_MARKER,
  SELLER_REVIEW_ACCOUNT_PHONE_MARKER,
  SELLER_REVIEW_SAMPLE_CONSUMER_PHONE_MARKER,
} from "@apps/backend/modules/auth/constants/auth.constants";
import { EMPTIED_STORE_BUSINESS_NO } from "@apps/backend/modules/data-retention/constants/data-retention.constants";
import { MemberConsumerService } from "@apps/backend/modules/member-management/services/member-consumer.service";
import { MemberSellerService } from "@apps/backend/modules/member-management/services/member-seller.service";
import { OrderStatus } from "@apps/backend/modules/order/constants/order.constants";
import { AdminStatisticsService } from "@apps/backend/modules/statistics/admin/services/admin-statistics.service";
import { getSeoulYmd } from "@apps/backend/modules/statistics/common/utils/statistics-datetime.util";
import {
  DEMO_STORE_BUSINESS_NO,
  REVIEW_STORE_BUSINESS_NO,
} from "@apps/backend/modules/store/constants/store.constants";
import { StoreManagementService } from "@apps/backend/modules/store-management/services/store-management.service";
import { getTestPrisma } from "@apps/backend/test/integration/db";
import {
  createTestConsumer,
  createTestOrder,
  createTestProduct,
  createTestSeller,
  createTestStore,
} from "@apps/backend/test/integration/factories";

/** 관리자 숫자와 목록에서 앱 심사용 계정·가게와 예시 스토어를 뺀다(12-22 검토 — 실제 가게 0곳인데 숫자에 섞여 보였다) */
describe("관리자 숫자에서 심사용·예시 빼기 (integration)", () => {
  async function seed() {
    const prisma = getTestPrisma();
    const consumer = await createTestConsumer(prisma);
    await createTestConsumer(prisma, { phone: REVIEW_LOGIN_ACCOUNT_PHONE_MARKER });
    const sampleConsumer = await createTestConsumer(prisma, {
      phone: SELLER_REVIEW_SAMPLE_CONSUMER_PHONE_MARKER,
    });
    const verified = { sellerVerificationStatus: "BUSINESS_VERIFIED" as const };
    const seller = await createTestSeller(prisma, verified);
    const reviewSeller = await createTestSeller(prisma, {
      ...verified,
      phone: SELLER_REVIEW_ACCOUNT_PHONE_MARKER,
    });
    const sell = async (sellerId: string, consumerId: string, businessNo?: string) => {
      const store = await createTestStore(prisma, sellerId, businessNo ? { businessNo } : {});
      const product = await createTestProduct(prisma, store.id);
      await createTestOrder(
        prisma,
        { consumerId, productId: product.id, storeId: store.id },
        { orderStatus: OrderStatus.PICKUP_COMPLETED, totalPrice: 10000 },
      );
      return store;
    };
    const real = await sell(seller.id, consumer.id);
    await sell(seller.id, sampleConsumer.id, DEMO_STORE_BUSINESS_NO);
    await sell(reviewSeller.id, sampleConsumer.id, REVIEW_STORE_BUSINESS_NO);
    // 사장님이 탈퇴해 거래 기록만 남은 가게: 가게 수에서는 빠지고 그 주문은 실제 거래라 센다
    await sell(seller.id, consumer.id, EMPTIED_STORE_BUSINESS_NO);
    return { prisma, consumer, seller, real };
  }

  it("가입·주문·스토어 수와 날짜별 추이에서 뺀다", async () => {
    const { prisma } = await seed();
    const statistics = new AdminStatisticsService(prisma);

    const users = await statistics.getUsers();
    expect(users.consumers).toMatchObject({ total: 1, today: 1, last30Days: 1, withdrawn: 0 });
    expect(users.sellers).toMatchObject({ total: 1, today: 1, last30Days: 1, withdrawn: 0 });
    expect(await statistics.getOrders()).toEqual({
      total: 2,
      gmv: 20000,
      byStatus: [{ status: OrderStatus.PICKUP_COMPLETED, count: 2 }],
    });
    const { stores, businessVerifiedStores } = await statistics.getStores();
    expect(stores).toEqual({ total: 1, today: 1, last7Days: 1, last30Days: 1 });
    expect(businessVerifiedStores).toEqual({ total: 1, today: 1, last7Days: 1, last30Days: 1 });

    const today = getSeoulYmd(new Date());
    const { days } = await statistics.getDailyTrends({ startDate: today, endDate: today });
    expect(days).toEqual([
      expect.objectContaining({
        newConsumers: 1,
        newSellers: 1,
        orderCount: 2,
        gmv: 20000,
        newStores: 1,
        newBusinessVerifiedStores: 1,
      }),
    ]);
  });

  it("회원·스토어 목록은 excludeSamples일 때만 뺀다(주간 수집은 모두 읽어 스스로 나눈다)", async () => {
    const { prisma, consumer, seller, real } = await seed();
    const consumers = new MemberConsumerService(prisma);
    const sellers = new MemberSellerService(prisma, {} as never);
    const stores = new StoreManagementService(prisma);

    expect((await consumers.list({})).data).toHaveLength(3);
    expect((await consumers.list({ excludeSamples: true })).data.map((c) => c.id)).toEqual([
      consumer.id,
    ]);
    expect((await sellers.list({})).data).toHaveLength(2);
    expect((await sellers.list({ excludeSamples: true })).data.map((s) => s.id)).toEqual([
      seller.id,
    ]);
    expect((await stores.list({})).data).toHaveLength(4);
    // 거래 기록만 남은 가게는 목록에 그대로 보인다(탈퇴한 가게로 찾을 수 있게)
    const listed = await stores.list({ excludeSamples: true });
    expect(listed.meta.totalItems).toBe(2);
    expect(listed.data.map((s) => s.id)).toContain(real.id);
  });
});
