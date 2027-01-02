import {
  CustomOptionType,
  EnableStatus,
} from "@apps/backend/modules/product/constants/product.constants";
import { parseCustomOptions } from "@apps/backend/modules/product/utils/product-custom-option.util";
import {
  parseSizeOptions,
  sizeOptionLabel,
} from "@apps/backend/modules/product/utils/product-size-option.util";
import { SELLER_ORDER_STATISTICS_TOP_PRODUCTS_LIMIT } from "@apps/backend/modules/statistics/seller/constants/seller-order-statistics.constants";
import type { SellerOrderPickStatDto } from "@apps/backend/modules/statistics/seller/dto/seller-order-insights.dto";
import {
  countYmdDays,
  getSeoulYmd,
} from "@apps/backend/modules/statistics/common/utils/statistics-datetime.util";

/** 며칠 전에 예약하는지 칸 수: 당일, 1~6일, 7일 이상 */
const LEAD_DAY_BUCKETS = 8;

/** 옵션값 하나. 옵션이 달라도 값 이름이 같을 수 있어("없음") 옵션 이름과 함께 구분한다 */
type OptionPick = { name: string; label: string };
const optionKey = ({ name, label }: OptionPick): string => JSON.stringify([name, label]);

type PickCatalog = { sizes: string[]; options: OptionPick[] };

type OrderForPicks = {
  orderItems: { sizeDisplayName: string | null; selectedOptions: unknown }[];
};

/** 지금 파는 상품의 크기·옵션값(보이게 둔 것만). 아직 아무도 고르지 않은 것도 0으로 보이려고 쓴다 */
export function listProductPicks(
  products: { cakeSizeOptions: unknown; customOptions: unknown }[],
): PickCatalog {
  const sizes = new Set<string>();
  const options = new Map<string, OptionPick>();
  for (const product of products) {
    for (const size of parseSizeOptions(product.cakeSizeOptions)) {
      if (size.visible === EnableStatus.ENABLE) sizes.add(sizeOptionLabel(size));
    }
    for (const option of parseCustomOptions(product.customOptions)) {
      if (option.visible !== EnableStatus.ENABLE) continue;
      for (const choice of option.choices ?? []) {
        if (choice.visible !== EnableStatus.ENABLE) continue;
        const pick = { name: option.name, label: choice.label };
        options.set(optionKey(pick), pick);
      }
    }
  }
  return { sizes: [...sizes], options: [...options.values()] };
}

/** 주문에 남은 선택 내역(주문할 때 이름 그대로)에서 고른 옵션값 */
function pickedOptions(selectedOptions: unknown): OptionPick[] {
  if (!Array.isArray(selectedOptions)) return [];
  return selectedOptions.flatMap((raw: unknown): OptionPick[] => {
    const option = raw as { type?: unknown; name?: unknown; choices?: unknown } | null;
    if (
      typeof option?.name !== "string" ||
      !Array.isArray(option.choices) ||
      (option.type !== CustomOptionType.SINGLE_SELECT &&
        option.type !== CustomOptionType.MULTI_SELECT)
    ) {
      return [];
    }
    const name = option.name;
    return option.choices.flatMap((choice: { label?: unknown } | null) =>
      typeof choice?.label === "string" ? [{ name, label: choice.label }] : [],
    );
  });
}

/** 한 주문에서 같은 것을 여러 개 골라도 한 건 */
function countOrders(orders: OrderForPicks[], keysOf: (order: OrderForPicks) => string[]) {
  const counts = new Map<string, number>();
  for (const order of orders) {
    for (const key of new Set(keysOf(order))) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

/** 많은 순(수가 같으면 상품에 적은 순서) */
function topRows<T extends { orders: number }>(rows: T[]): T[] {
  return rows
    .sort((a, b) => b.orders - a.orders)
    .slice(0, SELLER_ORDER_STATISTICS_TOP_PRODUCTS_LIMIT);
}

export function buildPickStats(
  orders: OrderForPicks[],
  catalog: PickCatalog,
): { sizes: SellerOrderPickStatDto[]; options: SellerOrderPickStatDto[] } {
  const sizeCounts = countOrders(orders, (order) =>
    order.orderItems.flatMap((item) => (item.sizeDisplayName ? [item.sizeDisplayName] : [])),
  );
  const sizes = [...new Set([...catalog.sizes, ...sizeCounts.keys()])].map((label) => ({
    label,
    orders: sizeCounts.get(label) ?? 0,
  }));

  const optionCounts = countOrders(orders, (order) =>
    order.orderItems.flatMap((item) => pickedOptions(item.selectedOptions).map(optionKey)),
  );
  const optionKeys = new Set([...catalog.options.map(optionKey), ...optionCounts.keys()]);
  const options = topRows(
    [...optionKeys].map((key) => {
      const [name, label] = JSON.parse(key) as [string, string];
      return { name, label, orders: optionCounts.get(key) ?? 0 };
    }),
  );

  return {
    sizes: topRows(sizes),
    // 보이는 줄에 같은 이름이 둘이면 어느 옵션인지 붙인다("없음 (초)")
    options: options.map(({ name, label, orders }) => ({
      label:
        options.filter((option) => option.label === label).length > 1
          ? `${label} (${name})`
          : label,
      orders,
    })),
  };
}

/** 픽업 며칠 전에 예약했는지(한국 날짜 차이). 픽업 날이 없는 주문은 뺀다 */
export function countLeadDays(orders: { createdAt: Date; pickupDate: Date | null }[]): number[] {
  const counts = Array.from({ length: LEAD_DAY_BUCKETS }, () => 0);
  for (const { createdAt, pickupDate } of orders) {
    if (!pickupDate) continue;
    const days = countYmdDays(getSeoulYmd(createdAt), getSeoulYmd(pickupDate)) - 1;
    counts[Math.min(Math.max(days, 0), LEAD_DAY_BUCKETS - 1)] += 1;
  }
  return counts;
}
