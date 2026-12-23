import type { PrismaService } from "@apps/backend/infra/database/prisma.service";

/**
 * 손님이 채팅에서 차단한 가게가 하나라도 있는지(P-81 — 차단한 가게와는 견적도 오가지 않는다).
 * Picake 가게는 `storeId`, 입점 전 가게는 카카오 장소 번호로 찾는다(같은 장소는 채팅방 하나를 같이 쓴다).
 * 이름만 적은 가게는 어느 방인지 알 수 없어 보지 않는다.
 */
export async function isAnyShopBlockedByConsumer(
  prisma: PrismaService,
  consumerId: string,
  target: { storeIds?: string[]; kakaoPlaceIds?: string[] },
): Promise<boolean> {
  const shop = [
    ...(target.storeIds?.length ? [{ storeId: { in: target.storeIds } }] : []),
    ...(target.kakaoPlaceIds?.length ? [{ kakaoPlaceId: { in: target.kakaoPlaceIds } }] : []),
  ];
  if (shop.length === 0) return false;
  const blocked = await prisma.chatThread.count({
    where: { consumerId, blockedByConsumerAt: { not: null }, shop: { OR: shop } },
  });
  return blocked > 0;
}

/** 그 손님과 어느 쪽이든 차단한 가게(채팅방 기준). 견적을 골라도 서로 말할 수 없으므로 고를 수 없게 한다(P-81, 12-23 검토) */
export async function findBlockedShopIds(
  prisma: PrismaService,
  consumerId: string,
  shopIds: string[],
): Promise<Set<string>> {
  if (shopIds.length === 0) return new Set();
  const threads = await prisma.chatThread.findMany({
    where: {
      consumerId,
      shopId: { in: shopIds },
      OR: [{ blockedByShopAt: { not: null } }, { blockedByConsumerAt: { not: null } }],
    },
    select: { shopId: true },
  });
  return new Set(threads.map((t) => t.shopId));
}
