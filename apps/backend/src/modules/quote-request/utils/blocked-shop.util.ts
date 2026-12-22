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
