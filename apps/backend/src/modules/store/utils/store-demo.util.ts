import type { Prisma } from "@apps/backend/infra/database/prisma/generated/client";
import { SAMPLE_PRODUCT_NUMBERS } from "@apps/backend/modules/auth/utils/seller-review-sample.util";
import { DEMO_STORE_BUSINESS_NO } from "@apps/backend/modules/store/constants/store.constants";

/**
 * 사장님마다 예시 스토어 열기·지우기를 한 줄로 세우는 잠금 이름(트랜잭션 안 `pg_advisory_xact_lock`).
 * 예시 스토어 열기와 스토어 만들기가 동시에 들어와도(두 기기) 둘이 같이 남지 않게 한다
 */
export const demoStoreLockKey = (sellerId: string): string => `demo-store:${sellerId}`;

/**
 * 사장님의 예시 스토어를 지운다(가입 뒤 먼저 둘러보는 가게, store.constants `DEMO_STORE_BUSINESS_NO`).
 *
 * - 실제 스토어를 만들 때(`moveToStoreId`): 사장님이 예시 스토어에 직접 올린 상품(예시 상품 둘 말고)·직접 적은 주문·피드는
 *   새 스토어로 옮긴 뒤 지운다. 스토어를 만들기 전에 올려 둔 것을 잃지 않게. 상품은 숨김으로 옮긴다(사장님이 켬).
 * - 탈퇴할 때: 옮기지 않고 지운다(직접 적은 주문은 부르는 쪽이 사진 파일과 함께 먼저 지운다).
 *
 * 예시 주문·예시 상품·알림 설정은 가게를 지우면 같이 지워진다. 앱 안 알림과 가게 명부 줄(Shop)은 가게와 묶이지 않아
 * 따로 지운다(명부 줄을 지우면 예시 대화·신고가 같이 지워진다).
 * 대화에 사장님이 보낸 사진 파일은 트랜잭션 밖에서 지워야 해서 주소만 돌려준다(부르는 쪽이 커밋 뒤
 * `UploadService.deleteFilesByUrl`로 지운다 — 채팅 보관 기간 정리와 같은 방법).
 * @returns 지운 예시 스토어 id와 그 대화의 사진 주소
 */
export async function removeDemoStores(
  tx: Prisma.TransactionClient,
  sellerId: string,
  moveToStoreId?: string,
): Promise<{ ids: string[]; chatPhotoUrls: string[] }> {
  // 예시 스토어 열기(StoreDemoService)와 같은 잠금: 여는 중이면 끝난 뒤 지운다
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${demoStoreLockKey(sellerId)}))`;
  const demos = await tx.store.findMany({
    where: { sellerId, businessNo: DEMO_STORE_BUSINESS_NO },
    select: { id: true },
  });
  const ids = demos.map((store) => store.id);
  if (ids.length === 0) return { ids, chatPhotoUrls: [] };

  if (moveToStoreId) {
    // 상품은 숨김으로 옮긴다 — 예시 스토어에서 시험 삼아 올린 상품이 새 스토어에서 바로 손님에게 보이지 않게(12-22 운영자).
    // 사장님이 상품 화면에서 하나씩 켠다
    await tx.product.updateMany({
      where: { storeId: { in: ids }, productNumber: { notIn: SAMPLE_PRODUCT_NUMBERS } },
      data: { storeId: moveToStoreId, visibilityStatus: "DISABLE" },
    });
    await tx.manualOrder.updateMany({
      where: { storeId: { in: ids } },
      data: { storeId: moveToStoreId },
    });
    await tx.storeFeed.updateMany({
      where: { storeId: { in: ids } },
      data: { storeId: moveToStoreId },
    });
    // 예시 스토어에서 만든 달력 내보내기 주소도 옮긴다 — 휴대폰 달력에 구독해 둔 주소가 스토어를 만들면서 끊기지 않게
    // (직접 적은 주문을 옮기는 것과 같은 까닭, 12-22 검토). 새 스토어에 주소가 이미 있으면 그대로 둔다
    const feed = await tx.store.findFirst({
      where: { id: { in: ids }, calendarFeedToken: { not: null } },
      select: { id: true, calendarFeedToken: true, calendarFeedShowCustomer: true },
    });
    if (feed) {
      await tx.store.update({ where: { id: feed.id }, data: { calendarFeedToken: null } });
      await tx.store.updateMany({
        where: { id: moveToStoreId, calendarFeedToken: null },
        data: {
          calendarFeedToken: feed.calendarFeedToken,
          calendarFeedShowCustomer: feed.calendarFeedShowCustomer,
        },
      });
    }
  }

  const messages = await tx.chatMessage.findMany({
    where: { thread: { shop: { storeId: { in: ids } } }, imageUrls: { isEmpty: false } },
    select: { imageUrls: true },
  });
  await tx.userNotification.deleteMany({ where: { storeId: { in: ids } } });
  await tx.shop.deleteMany({ where: { storeId: { in: ids } } });
  await tx.store.deleteMany({ where: { id: { in: ids } } });
  return { ids, chatPhotoUrls: messages.flatMap((message) => message.imageUrls) };
}
