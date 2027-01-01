import { Prisma } from "@apps/backend/infra/database/prisma/generated/client";
import type { PrismaService } from "@apps/backend/infra/database/prisma.service";
import { productCategoryFromKeyword } from "@apps/backend/modules/product/utils/product-category.util";
import {
  isGenericCakeWord,
  searchSpellings,
} from "@apps/backend/modules/product/utils/product-search.util";
import type { ProductSearchStores } from "@apps/backend/modules/product/utils/product-search.util";
import {
  buildStoreWhereForRegionWord,
  regionNameAtStart,
} from "@apps/backend/modules/store/utils/region-filter.util";

/** 가게 이름으로 볼 검색어의 가장 짧은 길이 (띄어쓰기 빼고). 짧은 말은 가게 이름 앞부분과 우연히 맞기 쉽다 */
const MIN_STORE_NAME_LENGTH = 3;
const MAX_WORDS = 6;

type WordParts = { region: string; rest: string };

/**
 * 한 말을 동네와 나머지로 나눈다: "수원떡케이크" → 수원 + 떡케이크, "장안구" → 장안구, "수원역" → 수원.
 * 붙여 쓴 말은 뒤가 찾는 말다울 때만 나눈다 — "고양이케이크"(고양 + 이케이크)는 나누지 않는다
 */
export function splitRegionWord(word: string): WordParts {
  const region = regionNameAtStart(word);
  if (!region) return { region: word, rest: "" };
  const rest = word.slice(region.length);
  if (rest === "역") return { region, rest: "" };
  const restBase = rest.replace(/(케이크|케익)$/, "");
  const searchable =
    rest !== restBase
      ? restBase.length !== 1 || restBase === "떡"
      : productCategoryFromKeyword(rest) !== undefined;
  return searchable ? { region, rest } : { region: word, rest: "" };
}

/**
 * 손님 검색어가 가게 이름이나 동네를 뜻하는지 가게 표에서 찾아 둔다.
 * 상품 이름·태그에는 가게 이름도 동네도 없어서, 전에는 "마음샘플케이크"·"수원 떡케이크"가 결과 없음이었다(2027-01-02).
 * 목록(Prisma)과 정렬용 SQL이 같은 결과를 쓰도록 조건이 아니라 가게 번호로 돌려준다
 */
export async function findSearchStores(
  prisma: PrismaService,
  keyword: string,
): Promise<ProductSearchStores> {
  const trimmed = keyword.trim();
  if (!trimmed) return { namedStoreIds: [], region: null };
  const [named, region] = await Promise.all([
    findNamedStoreIds(prisma, trimmed),
    findRegionStores(prisma, trimmed),
  ]);
  // "마음샘플케이크 수원"·"장안구 마음샘플": 동네를 뺀 말이 그 동네 가게의 이름이면 그 가게
  const namedInRegion = region?.rest
    ? (await findNamedStoreIds(prisma, region.rest)).filter((id) => region.storeIds.includes(id))
    : [];
  return { namedStoreIds: [...new Set([...named, ...namedInRegion])], region };
}

/** 검색어로 이름이 시작하는 가게 (띄어쓰기는 보지 않는다: "마음 샘플" = "마음샘플케이크") */
async function findNamedStoreIds(prisma: PrismaService, trimmed: string): Promise<string[]> {
  const compact = trimmed.replace(/\s+/g, "");
  if (
    compact.length < MIN_STORE_NAME_LENGTH ||
    productCategoryFromKeyword(trimmed) !== undefined ||
    trimmed.split(/\s+/).every(isGenericCakeWord)
  ) {
    return [];
  }
  const patterns = searchSpellings(compact).map((t) => `${t.replace(/[\\%_]/g, "\\$&")}%`);
  const rows = await prisma.$queryRaw<{ id: string }[]>(
    Prisma.sql`SELECT id FROM stores WHERE replace(name, ' ', '') ILIKE ANY (${patterns})`,
  );
  return rows.map((row) => row.id);
}

async function findRegionStores(
  prisma: PrismaService,
  trimmed: string,
): Promise<ProductSearchStores["region"]> {
  const words = trimmed.split(/\s+/).map((word) => word.replace(/^#/, ""));
  const parts = await Promise.all(
    words.slice(0, MAX_WORDS).map(async (word) => {
      const split = splitRegionWord(word);
      const where = buildStoreWhereForRegionWord(split.region);
      const stores = where ? await prisma.store.findMany({ where, select: { id: true } }) : [];
      return { word, rest: split.rest, storeIds: stores.map((store) => store.id) };
    }),
  );
  const regions = parts.filter((part) => part.storeIds.length > 0);
  if (regions.length === 0) return null;

  // "수원 장안구"처럼 동네가 여럿이면 모두에 드는 가게만
  const storeIds = regions
    .map((part) => part.storeIds)
    .reduce((common, ids) => common.filter((id) => ids.includes(id)));
  const rest = [
    ...parts.map((part) => (part.storeIds.length > 0 ? part.rest : part.word)),
    ...words.slice(MAX_WORDS),
  ].filter((word) => word && !isGenericCakeWord(word));
  return storeIds.length > 0 ? { storeIds, rest: rest.join(" ") } : null;
}
