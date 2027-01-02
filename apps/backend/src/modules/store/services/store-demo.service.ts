import { randomBytes } from "crypto";
import { BadRequestException, Injectable } from "@nestjs/common";
import { PrismaService } from "@apps/backend/infra/database/prisma.service";
import { LoggerUtil } from "@apps/backend/common/utils/logger.util";
import {
  REVIEW_SAMPLE_PRODUCTS,
  buildDemoProductCreateData,
  buildDemoStoreCreateData,
  buildReviewSampleOrders,
  resetSampleChat,
  resetSampleVisits,
  upsertSampleConsumer,
} from "@apps/backend/modules/auth/utils/seller-review-sample.util";
import {
  DEMO_STORE_BUSINESS_NO,
  STORE_ERROR_MESSAGES,
  isSampleStoreBusinessNo,
} from "@apps/backend/modules/store/constants/store.constants";
import { demoStoreLockKey } from "@apps/backend/modules/store/utils/store-demo.util";

const SAMPLE_PRODUCT_SELECT = {
  id: true,
  name: true,
  salePrice: true,
  images: true,
  productNumber: true,
} as const;

/**
 * 예시 스토어(2026-12-17): 가입한 사장님이 사업자 정보를 넣기 전에 판매자 앱 기능을 먼저 둘러보는 가게.
 *
 * 12-17까지 가입한 바깥 사장님 3명이 모두 스토어 만들기 첫 단계(사업자 정보)에서 10초 안에 나갔다. 가입 직후
 * "예시 스토어 둘러보기"를 고르면 예시 상품 둘·상태별 예시 주문 여덟 건·예시 대화 하나가 있는 가게를 연다
 * (심사용 가게와 같은 예시 데이터, seller-review-sample.util). 손님 목록·예약·운영 숫자·휴대폰 알림에서는 빠진다
 * (store.constants `DEMO_STORE_BUSINESS_NO`). 실제 스토어를 만들면 지운다(store-demo.util).
 */
@Injectable()
export class StoreDemoService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * 예시 스토어를 연다. 사장님마다 하나: 이미 있으면 그 스토어를, 없으면 새로 만들어 돌려준다.
   * 실제 스토어가 있는 사장님은 열 수 없다(실제 스토어를 만들면 예시 스토어를 지우므로 둘이 같이 있지 않다).
   */
  async openForSeller(sellerId: string, now: Date = new Date()): Promise<{ id: string }> {
    const result = await this.prisma.$transaction(
      async (tx) => {
        // 버튼을 두 번 눌러도 하나만 만든다. 스토어 만들기(removeDemoStores)와 같은 잠금이라 동시에 들어와도 둘이 같이 남지 않는다
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${demoStoreLockKey(sellerId)}))`;
        const stores = await tx.store.findMany({
          where: { sellerId },
          select: { id: true, businessNo: true },
        });
        const existing = stores.find((store) => store.businessNo === DEMO_STORE_BUSINESS_NO);
        if (existing) return { id: existing.id, created: false };
        if (stores.some((store) => !isSampleStoreBusinessNo(store.businessNo))) {
          throw new BadRequestException(STORE_ERROR_MESSAGES.DEMO_STORE_NOT_NEEDED);
        }

        const store = await tx.store.create({
          data: buildDemoStoreCreateData(sellerId),
          select: { id: true, name: true },
        });
        const products = [];
        for (const sample of REVIEW_SAMPLE_PRODUCTS) {
          products.push(
            await tx.product.create({
              data: buildDemoProductCreateData(store.id, sample),
              select: SAMPLE_PRODUCT_SELECT,
            }),
          );
        }
        const consumer = await upsertSampleConsumer(tx);
        const orders = buildReviewSampleOrders({
          now,
          storeId: store.id,
          storeName: store.name,
          consumerId: consumer.id,
          products,
          // 예시 스토어는 사장님마다 생겨 같은 날 여럿이 될 수 있다 — 주문 번호가 겹치지 않게 심사용(3자)보다 길게
          randomSuffix: () => randomBytes(3).toString("hex").slice(0, 5).toUpperCase(),
        });
        for (const data of orders) {
          await tx.order.create({ data });
        }
        await resetSampleChat(tx, { now, store, consumerId: consumer.id });
        await resetSampleVisits(tx, { now, storeId: store.id, products });
        return { id: store.id, created: true };
      },
      { maxWait: 5000, timeout: 20000 },
    );
    if (result.created) {
      LoggerUtil.log(`예시 스토어 만듦 - sellerId: ${sellerId}, storeId: ${result.id}`);
    }
    return { id: result.id };
  }
}
