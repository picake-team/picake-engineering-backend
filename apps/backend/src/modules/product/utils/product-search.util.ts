import { Prisma } from "@apps/backend/infra/database/prisma/generated/client";
import {
  EnableStatus,
  ProductCategoryType,
  ProductOrderMethod,
} from "@apps/backend/modules/product/constants/product.constants";
import { productCategoryFromKeyword } from "@apps/backend/modules/product/utils/product-category.util";

/** 다르게 적는 같은 말. 이름과 태그에 어느 쪽으로 적혀 있어도 찾는다 */
const SAME_WORDS = [
  ["케이크", "케익"],
  ["앙금플라워", "앙금꽃"],
] as const;

/**
 * 친 말과, 다르게 적은 같은 말: "떡케익" → ["떡케익", "떡케이크"].
 * 전에는 "떡케익"으로 찾으면 이름이 "떡케이크"인 상품이 빠졌다(2027-01-02)
 */
export function searchSpellings(text: string): string[] {
  let spellings = [text];
  for (const [a, b] of SAME_WORDS) {
    spellings = spellings.flatMap((spelling) => [
      spelling,
      spelling.replaceAll(a, b),
      spelling.replaceAll(b, a),
    ]);
  }
  return [...new Set(spellings)];
}

/**
 * 검색어와 search_tags exact match 시 비교할 변형 목록.
 * 판매자 입력 태그는 `#연인` 형태, 사용자 검색은 `연인`·`#연인` 모두 허용.
 */
export function getProductSearchTagVariants(keyword: string): string[] {
  const trimmed = keyword.trim();
  if (!trimmed) return [];

  const variants = new Set<string>();
  for (const spelling of searchSpellings(trimmed)) {
    variants.add(spelling);
    if (spelling.startsWith("#")) {
      const withoutHash = spelling.slice(1).trim();
      if (withoutHash) variants.add(withoutHash);
    } else {
      variants.add(`#${spelling}`);
    }
  }
  return [...variants];
}

/**
 * 검색어에서 빼는 말: 거의 모든 상품에 해당해 거르는 힘이 없는데, 친 말을 통째로 찾으면 이름의 차례가 조금만 달라도 못 찾게 한다.
 * 손님 웹 디자인 검색(design.util CAKE_WORDS)과 같은 말이다.
 */
const CAKE_WORDS = new Set([
  "케이크",
  "케익",
  "주문제작",
  "주문",
  "제작",
  "커스텀",
  "디자인",
  "수제",
  "맞춤",
]);
/** 찾는 말 뒤에 흔히 붙이는, 거르는 힘이 없는 말 ("수원 케이크 맛집", "떡케이크 추천") */
const FILLER_WORDS = new Set([
  "맛집",
  "추천",
  "가게",
  "매장",
  "공방",
  "전문점",
  "전문",
  "근처",
  "픽업",
  "예약",
  "가격",
  "선물",
  "선물용",
  "파는곳",
  "파는",
  "곳",
]);
/** 어느 케이크에나 맞는 말인지 ("케이크", "주문제작", "맛집") */
export function isGenericCakeWord(word: string): boolean {
  return CAKE_WORDS.has(word) || FILLER_WORDS.has(word);
}

const CAKE_TAIL = /(케이크|케익)$/;
const JOINED_RICE_CAKE = /^(.+)(떡(?:케이크|케익))$/;
const MAX_SEARCH_WORDS = 6;

/**
 * 띄어 쓴 말마다 하나씩. 붙여 쓴 "환갑떡케이크"는 환갑·떡케이크로 나눈다 — 끝의 케이크만 떼면 "환갑떡"이 남아
 * "환갑 2단 떡케이크"를 찾지 못했다(2027-01-02)
 */
function typedWords(keyword: string): string[] {
  return keyword.split(/\s+/).flatMap((typed) => {
    const word = typed.replace(/^#/, "");
    const joined = JOINED_RICE_CAKE.exec(word);
    return joined ? [joined[1], joined[2]] : [word];
  });
}

/**
 * 여러 말로 찾을 때 저마다 맞출 말: "초코 빈티지 케이크" → ["초코", "빈티지"].
 * 친 말 그대로와 같거나("곰") 남는 말이 없으면("주문제작 케이크") 빈 배열 — 통째로만 찾는다.
 */
export function productSearchWords(keyword: string): string[] {
  const trimmed = keyword.trim();
  const typed = typedWords(trimmed).filter((word) => word && !CAKE_WORDS.has(word));
  // "떡케이크 추천"은 떡케이크만. "선물 케이크"처럼 흔히 붙이는 말만 남으면 그 말로 찾는다
  const specific = typed.filter((word) => !FILLER_WORDS.has(word));
  const words = new Set(
    (specific.length > 0 ? specific : typed).map((word) => {
      // "곰인형케이크" → 곰인형. 한 글자만 남으면(떡케이크 → 떡) 엉뚱한 이름에 걸려 그대로 둔다
      const base = word.replace(CAKE_TAIL, "");
      return base.length >= 2 ? base : word;
    }),
  );
  const list = [...words].slice(0, MAX_SEARCH_WORDS);
  return list.length === 1 && list[0] === trimmed ? [] : list;
}

/**
 * 여러 말 중 한 말을 이름에서 찾을 꼴(LIKE). 한 글자 말은 낱말 머리에서만 — "돌 케이크"에 "소용돌이 롤케이크"가 걸리지 않게
 * (손님 웹 productNamesMatch와 같은 규칙)
 */
function wordNamePatterns(word: string): string[] {
  return word.length >= 2 ? searchSpellings(word).map((w) => `%${w}%`) : [`${word}%`, `% ${word}%`];
}

/** 이름에 이 말이 들어 있는지(다르게 적은 같은 말도) */
function nameContains(text: string): { name: Prisma.StringFilter }[] {
  return searchSpellings(text).map((spelling) => ({
    name: { contains: spelling, mode: Prisma.QueryMode.insensitive },
  }));
}

/** wordNamePatterns와 같은 뜻의 Prisma 조건 */
function wordNameWhere(word: string): { name: Prisma.StringFilter }[] {
  const mode = Prisma.QueryMode.insensitive;
  return word.length >= 2
    ? nameContains(word)
    : [{ name: { startsWith: word, mode } }, { name: { contains: ` ${word}`, mode } }];
}

/**
 * 검색어가 가게 이름·동네를 뜻할 때 미리 찾아 둔 가게 (findSearchStores, 손님 검색만).
 * 상품 이름·태그로 찾은 결과에 더하기만 한다
 */
export type ProductSearchStores = {
  /** 이름이 검색어로 시작하는 가게 */
  namedStoreIds: string[];
  /** 검색어 속 동네의 가게와 동네를 뺀 나머지 말 ("수원 떡케이크" → "떡케이크", "수원 맛집" → "") */
  region: { storeIds: string[]; rest: string } | null;
};

type KeywordOptions = { customerList?: boolean; stores?: ProductSearchStores };

/** 사용자 목록·지도 검색에 쓰는 노출·판매 중 상품 조건 */
export const enabledProductListWhere: Prisma.ProductWhereInput = {
  visibilityStatus: EnableStatus.ENABLE,
  salesStatus: EnableStatus.ENABLE,
};

/**
 * 상품명(부분 일치) 또는 검색 태그(exact, # 변형 포함) 또는 같은 뜻 카테고리(연인·남친 → 연인·기념일 등) OR 조건.
 * 말이 여럿이면 친 말 그대로이거나, 말마다 이름·태그·카테고리 중 하나에 모두 맞는 상품("빈티지 케이크" → "빈티지 하트 케이크",
 * 2026-12-23 — 전에는 친 말이 이름에 그대로 있어야 했다)
 * product-list.service addCommonFilters와 동일 의미
 */
export function buildProductKeywordOrConditions(
  keyword: string,
  { stores, ...options }: KeywordOptions = {},
): Prisma.ProductWhereInput[] {
  const trimmed = keyword.trim();
  if (!trimmed) return [];

  const words = productSearchWords(trimmed);
  return [
    ...nameContains(trimmed),
    ...tagOrCategoryConditions(trimmed, options),
    ...(words.length > 0
      ? [
          {
            AND: words.map((word) => ({
              OR: [...wordNameWhere(word), ...tagOrCategoryConditions(word, options)],
            })),
          },
        ]
      : []),
    ...(stores?.namedStoreIds.length ? [{ storeId: { in: stores.namedStoreIds } }] : []),
    ...(stores?.region
      ? [
          {
            storeId: { in: stores.region.storeIds },
            ...(stores.region.rest
              ? { OR: buildProductKeywordOrConditions(stores.region.rest, options) }
              : {}),
          },
        ]
      : []),
  ];
}

/** 한 말(또는 친 말 전체)을 검색 태그·같은 뜻 카테고리에서 찾는 조건 */
function tagOrCategoryConditions(
  trimmed: string,
  options: { customerList?: boolean },
): Prisma.ProductWhereInput[] {
  const tagVariants = getProductSearchTagVariants(trimmed);
  const conditions: Prisma.ProductWhereInput[] = [];

  if (tagVariants.length > 0) {
    conditions.push({ searchTags: { hasSome: tagVariants } });
  }

  const category = productCategoryFromKeyword(trimmed);
  if (category) {
    // "당일"·"당일픽업"으로 찾을 때도 카테고리로 거를 때처럼 손님에게는 견적 받기 상품을 빼고 보인다(기획 I-01)
    conditions.push({
      productCategoryTypes: { has: category },
      ...(options.customerList && category === ProductCategoryType.SAME_DAY_PICKUP
        ? { orderMethod: ProductOrderMethod.RESERVATION }
        : {}),
    });
  }

  return conditions;
}

/**
 * 스토어 목록 검색: 스토어명(말이 여럿이면 모두 들어 있는 이름도) 또는 (노출·판매 중) 상품명·검색 태그.
 * stores를 주면 이름이 검색어로 시작하는 가게와, 검색어 속 동네에서 나머지 말에 맞는 가게도 찾는다
 */
export function buildStoreKeywordSearchWhere(
  keyword: string,
  stores?: ProductSearchStores,
): Prisma.StoreWhereInput {
  const trimmed = keyword.trim();
  if (!trimmed) return {};

  // 스토어 검색은 손님 목록에서만 쓴다
  const productKeywordOr = buildProductKeywordOrConditions(trimmed, { customerList: true });
  if (productKeywordOr.length === 0) return {};
  const words = productSearchWords(trimmed);

  return {
    OR: [
      ...nameContains(trimmed),
      ...(words.length > 0
        ? [
            {
              AND: words.map((word) => ({ OR: wordNameWhere(word) })),
            },
          ]
        : []),
      {
        products: {
          some: {
            ...enabledProductListWhere,
            OR: productKeywordOr,
          },
        },
      },
      ...(stores?.namedStoreIds.length ? [{ id: { in: stores.namedStoreIds } }] : []),
      ...(stores?.region
        ? [
            {
              AND: [
                { id: { in: stores.region.storeIds } },
                buildStoreKeywordSearchWhere(stores.region.rest),
              ],
            },
          ]
        : []),
    ],
  };
}

/**
 * Raw SQL 상품 검색 조건 (이름 ILIKE + search_tags 배열 overlap + 같은 뜻 카테고리).
 * 말이 여럿이면 buildProductKeywordOrConditions와 같게 말마다 모두 맞는 상품도 찾는다
 */
export function buildProductKeywordSearchSqlCondition(
  keyword: string,
  tableAlias = "p",
  { stores, ...options }: KeywordOptions = {},
): Prisma.Sql {
  const trimmed = keyword.trim();
  const wholePatterns = searchSpellings(trimmed).map((spelling) => `%${spelling}%`);
  const conditions = [phraseSqlCondition(trimmed, wholePatterns, tableAlias, options)];
  const words = productSearchWords(trimmed);
  if (words.length > 0) {
    const everyWord = Prisma.join(
      words.map((word) => phraseSqlCondition(word, wordNamePatterns(word), tableAlias, options)),
      " AND ",
    );
    conditions.push(Prisma.sql`(${everyWord})`);
  }
  const storeId = Prisma.raw(`${tableAlias}.store_id`);
  if (stores?.namedStoreIds.length) {
    conditions.push(Prisma.sql`${storeId} IN (${Prisma.join(stores.namedStoreIds)})`);
  }
  if (stores?.region) {
    const inRegion = Prisma.sql`${storeId} IN (${Prisma.join(stores.region.storeIds)})`;
    conditions.push(
      stores.region.rest
        ? Prisma.sql`(${inRegion} AND ${buildProductKeywordSearchSqlCondition(stores.region.rest, tableAlias, options)})`
        : inRegion,
    );
  }
  return conditions.length === 1 ? conditions[0] : Prisma.sql`(${Prisma.join(conditions, " OR ")})`;
}

function phraseSqlCondition(
  trimmed: string,
  namePatterns: string[],
  tableAlias: string,
  options: { customerList?: boolean },
): Prisma.Sql {
  const tagVariants = getProductSearchTagVariants(trimmed);
  const nameColumn = Prisma.raw(`${tableAlias}.name`);
  const category = productCategoryFromKeyword(trimmed);
  const reservableOnly =
    options.customerList && category === ProductCategoryType.SAME_DAY_PICKUP
      ? Prisma.sql` AND ${Prisma.raw(`${tableAlias}.order_method`)}::text = ${ProductOrderMethod.RESERVATION}`
      : Prisma.empty;
  const categoryCondition = category
    ? Prisma.sql` OR (${Prisma.raw(`${tableAlias}.product_category_types`)}::text[] && ARRAY[${category}]::text[]${reservableOnly})`
    : Prisma.empty;

  const nameCondition = Prisma.join(
    namePatterns.map((pattern) => Prisma.sql`${nameColumn} ILIKE ${pattern}`),
    " OR ",
  );
  if (tagVariants.length === 0) {
    return Prisma.sql`(${nameCondition}${categoryCondition})`;
  }

  return Prisma.sql`(
    ${nameCondition}
    OR ${Prisma.raw(`${tableAlias}.search_tags`)} && ARRAY[${Prisma.join(tagVariants)}]::text[]${categoryCondition}
  )`;
}
