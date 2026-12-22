import { EnableStatus } from "@apps/backend/modules/product/constants/product.constants";
import { CUSTOMER_ORDERABLE_STORE_WHERE } from "@apps/backend/modules/store/constants/store.constants";
import type { PrismaService } from "@apps/backend/infra/database/prisma.service";

/**
 * 손님에게 보이는 상품 판매 상태.
 *
 * 예약을 받지 않는 가게(정지·탈퇴한 사장님 가게, 예시 스토어 — `CUSTOMER_ORDERABLE_STORE_WHERE` 밖)의 상품은 판매중지로 보인다.
 * 상품 상세는 11-15부터 그렇게 했는데(P-91·P-102), 저장한 상품·최근 본 상품·가게 화면의 상품 칸·채팅 상품 카드는
 * 사장님이 고른 판매 상태를 그대로 줘서 "판매 중"으로 보이다 상세에서야 판매중지가 됐다(12-23 검토).
 */
export async function findCustomerOrderableStoreIds(
  prisma: Pick<PrismaService, "store">,
  storeIds: readonly string[],
): Promise<Set<string>> {
  const ids = [...new Set(storeIds)];
  if (ids.length === 0) return new Set<string>();
  const stores = await prisma.store.findMany({
    where: { id: { in: ids }, ...CUSTOMER_ORDERABLE_STORE_WHERE },
    select: { id: true },
  });
  return new Set(stores.map((s) => s.id));
}

/** 예약을 받지 않는 가게의 상품은 판매중지로 바꿔 돌려준다(나머지는 그대로) */
export function withCustomerSalesStatus<T extends { storeId: string; salesStatus: EnableStatus }>(
  items: readonly T[],
  orderableStoreIds: ReadonlySet<string>,
): T[] {
  return items.map((item) =>
    orderableStoreIds.has(item.storeId) ? item : { ...item, salesStatus: EnableStatus.DISABLE },
  );
}

/** 위 둘을 한 번에: 손님에게 줄 상품 응답 목록의 판매 상태를 맞춘다 */
export async function applyCustomerSalesStatus<
  T extends { storeId: string; salesStatus: EnableStatus },
>(prisma: Pick<PrismaService, "store">, items: readonly T[]): Promise<T[]> {
  if (items.length === 0) return [...items];
  const orderable = await findCustomerOrderableStoreIds(
    prisma,
    items.map((item) => item.storeId),
  );
  return withCustomerSalesStatus(items, orderable);
}
