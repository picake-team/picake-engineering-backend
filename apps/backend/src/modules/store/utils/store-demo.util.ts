import type { Prisma } from "@apps/backend/infra/database/prisma/generated/client";
import { SAMPLE_PRODUCT_NUMBERS } from "@apps/backend/modules/auth/utils/seller-review-sample.util";
import { DEMO_STORE_BUSINESS_NO } from "@apps/backend/modules/store/constants/store.constants";

/**
 * 사장님의 예시 스토어를 지운다(가입 뒤 먼저 둘러보는 가게, store.constants `DEMO_STORE_BUSINESS_NO`).
 *
 * - 실제 스토어를 만들 때(`moveToStoreId`): 사장님이 예시 스토어에 직접 올린 상품(예시 상품 둘 말고)·직접 적은 주문·피드는
 *   새 스토어로 옮긴 뒤 지운다. 스토어를 만들기 전에 올려 둔 것을 잃지 않게.
 * - 탈퇴할 때: 옮기지 않고 지운다(직접 적은 주문은 부르는 쪽이 사진 파일과 함께 먼저 지운다).
 *
 * 예시 주문·예시 상품·알림 설정은 가게를 지우면 같이 지워진다. 앱 안 알림과 가게 명부 줄(Shop)은 가게와 묶이지 않아
 * 따로 지운다(명부 줄을 지우면 예시 대화·신고가 같이 지워진다).
 * @returns 지운 예시 스토어 id
 */
export async function removeDemoStores(
  tx: Prisma.TransactionClient,
  sellerId: string,
  moveToStoreId?: string,
): Promise<string[]> {
  const demos = await tx.store.findMany({
    where: { sellerId, businessNo: DEMO_STORE_BUSINESS_NO },
    select: { id: true },
  });
  const ids = demos.map((store) => store.id);
  if (ids.length === 0) return [];

  if (moveToStoreId) {
    await tx.product.updateMany({
      where: { storeId: { in: ids }, productNumber: { notIn: SAMPLE_PRODUCT_NUMBERS } },
      data: { storeId: moveToStoreId },
    });
    await tx.manualOrder.updateMany({
      where: { storeId: { in: ids } },
      data: { storeId: moveToStoreId },
    });
    await tx.storeFeed.updateMany({
      where: { storeId: { in: ids } },
      data: { storeId: moveToStoreId },
    });
  }

  await tx.userNotification.deleteMany({ where: { storeId: { in: ids } } });
  await tx.shop.deleteMany({ where: { storeId: { in: ids } } });
  await tx.store.deleteMany({ where: { id: { in: ids } } });
  return ids;
}
