import { Prisma } from "@apps/backend/infra/database/prisma/generated/client";
import { STORE_REGION_DEPTHS } from "@apps/backend/modules/store/constants/store.constants";

/** 전지역을 의미하는 값 (regions 파라미터 단독 또는 2depth) */
const ALL_REGION_VALUE = "전지역";

/** 파싱된 지역 조건 한 건 (1depth:2depth) */
export interface ParsedRegionPair {
  depth1: string;
  depth2: string;
}

/**
 * regions 쿼리 파라미터 파싱
 * - 없음 / "전지역" / "전지역:전지역" → null (필터 미적용, 전지역)
 * - "서울:전지역" → [{ depth1: "서울", depth2: "전지역" }]
 * - "서울:강남,경기:수원" → [{ depth1: "서울", depth2: "강남" }, { depth1: "경기", depth2: "수원" }]
 */
export function parseRegionsParam(regions?: string | null): ParsedRegionPair[] | null {
  const trimmed = regions?.trim();
  if (!trimmed) return null;
  // 전지역, 전지역:전지역 → 전역(필터 미적용)으로 처리
  if (trimmed === ALL_REGION_VALUE || trimmed === `${ALL_REGION_VALUE}:${ALL_REGION_VALUE}`) {
    return null;
  }

  const pairs: ParsedRegionPair[] = [];
  const parts = trimmed
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);

  for (const part of parts) {
    const colonIndex = part.indexOf(":");
    if (colonIndex === -1) {
      if (part === ALL_REGION_VALUE) continue;
      continue;
    }
    const depth1 = part.slice(0, colonIndex).trim();
    const depth2 = part.slice(colonIndex + 1).trim();
    if (depth1 && depth2) {
      pairs.push({ depth1, depth2 });
    }
  }

  return pairs.length > 0 ? pairs : null;
}

/**
 * 주소 맨 앞에 올 수 있는 시·도 이름. 우편번호 검색·네이버 주소는 짧은 이름("충북", "강원특별자치도")을 주지만
 * 긴·옛 이름("충청북도", "강원도")으로 적힌 주소도 같은 시·도로 본다.
 */
const SIDO_PREFIXES: Record<string, string[]> = {
  충북: ["충북", "충청북도"],
  충남: ["충남", "충청남도"],
  전북: ["전북", "전라북도"],
  // 띄어쓰기까지 — "전남광주통합특별시"는 아래에서 시·군·구로 가른다
  전남: ["전남 ", "전라남도"],
  경북: ["경북", "경상북도"],
  경남: ["경남", "경상남도"],
};

/**
 * 2026-07-01 광주와 전남이 합쳐진 이름. 우편번호 검색·카카오가 두 곳 주소를 모두 이 이름으로 준다(2026-12-23 확인: 다음 우편번호
 * 검색에서 상무중앙로 → "전남광주통합특별시 서구 …", 순천 중앙로 → "전남광주통합특별시 순천시 …"). 동네 표는 손님이 아는 대로
 * "광주"(다섯 구)와 "전남"(시·군)을 나눠 두고, 이 이름으로 시작하는 주소는 바로 뒤의 시·군·구로 가른다
 */
const MERGED_SIDO = "전남광주통합특별시";
const MERGED_SIDO_LABELS: readonly string[] = ["광주", "전남"];

function mergedSidoPrefixes(group: (typeof STORE_REGION_DEPTHS)[number]): string[] {
  if (!MERGED_SIDO_LABELS.includes(group.depth1.label)) return [];
  return group.depth2
    .filter((d) => d.label !== ALL_REGION_VALUE)
    .flatMap((d) => d.searchKeywords as readonly string[])
    .map((sigungu) => `${MERGED_SIDO} ${sigungu}`);
}

/** 시·도 값(동네 표의 이름 또는 찾는 말) → 주소가 시작할 수 있는 이름들 */
function sidoPrefixes(value: string): string[] {
  const group = STORE_REGION_DEPTHS.find(
    (g) =>
      g.depth1.label === value || (g.depth1.searchKeywords as readonly string[]).includes(value),
  );
  if (!group) return [value];
  const label = group.depth1.label;
  // 이름("강원")으로 시작하면 긴 이름("강원특별자치도")도 같이 걸린다
  return [...(SIDO_PREFIXES[label] ?? [label]), ...mergedSidoPrefixes(group)];
}

/**
 * 시·도 조건: 주소(address 또는 roadAddress)가 그 시·도로 **시작**할 때만.
 * 들어 있기만 하면 넣던 때는 "부산 해운대구"가 대구에, "경기 광주시"가 광주광역시에 걸렸다(12-23)
 */
function addressStartsWithSidoCondition(values: string[]): Prisma.StoreWhereInput | null {
  const prefixes = [
    ...new Set(
      values
        .map((v) => v.trim())
        .filter(Boolean)
        .flatMap(sidoPrefixes),
    ),
  ];
  if (prefixes.length === 0) return null;
  return {
    OR: prefixes.flatMap((prefix) => [
      { address: { startsWith: prefix, mode: "insensitive" as const } },
      { roadAddress: { startsWith: prefix, mode: "insensitive" as const } },
    ]),
  };
}

/**
 * 시·군·구 조건: 주소에 그 이름이 **낱말로**(앞뒤 띄어쓰기) 들어 있을 때만.
 * 글자 일부만 맞아도 넣던 때는 "대구 달서구"가 서구에, "인천 남동구"가 동구에, "경기 남양주시"가 양주시에 걸렸다(12-23)
 */
function addressHasWordCondition(terms: string[]): Prisma.StoreWhereInput | null {
  const words = terms.map((term) => term.trim()).filter(Boolean);
  if (words.length === 0) return null;
  return {
    OR: words.flatMap((word) => [
      { address: { contains: ` ${word} `, mode: "insensitive" as const } },
      { address: { endsWith: ` ${word}`, mode: "insensitive" as const } },
      { roadAddress: { contains: ` ${word} `, mode: "insensitive" as const } },
      { roadAddress: { endsWith: ` ${word}`, mode: "insensitive" as const } },
    ]),
  };
}

/** 한 쌍(1depth:2depth)에 해당하는 스토어 조건. 2depth가 "전지역"이면 1depth만 검사 */
function buildStoreWhereForOneRegionPair(pair: ParsedRegionPair): Prisma.StoreWhereInput {
  const depth1Condition = addressStartsWithSidoCondition([pair.depth1]) ?? {};
  if (pair.depth2 === ALL_REGION_VALUE) return depth1Condition;

  const depth2Condition = addressHasWordCondition([pair.depth2]);
  if (!depth2Condition) return depth1Condition;

  return {
    AND: [depth1Condition, depth2Condition],
  };
}

/**
 * 파싱된 지역 목록으로 스토어 목록/상품 목록용 StoreWhereInput 생성
 * 여러 쌍은 OR 조건 (해당 지역 중 하나라도 만족하면 포함)
 */
export function buildStoreWhereInputForRegions(
  parsed: ParsedRegionPair[] | null,
): Prisma.StoreWhereInput | null {
  if (!parsed || parsed.length === 0) return null;
  if (parsed.length === 1) return buildStoreWhereForOneRegionPair(parsed[0]);
  return {
    OR: parsed.map((p) => buildStoreWhereForOneRegionPair(p)),
  };
}

/**
 * 1depth·2depth 검색 키워드로 스토어 조건 생성
 * 지역별 스토어 수 집계용. depth2Keywords가 비어 있으면 "전지역"(1depth만 매칭)
 */
export function buildStoreWhereForRegionKeywords(
  depth1Keywords: string[],
  depth2Keywords: string[],
): Prisma.StoreWhereInput {
  const depth1Condition = addressStartsWithSidoCondition(depth1Keywords) ?? {};
  if (depth2Keywords.length === 0) {
    return depth1Condition;
  }

  const depth2Condition = addressHasWordCondition(depth2Keywords);
  if (!depth2Condition) {
    return depth1Condition;
  }

  // 양쪽 조건이 모두 존재하면 AND, 한쪽만 있으면 그 조건만 사용
  if (Object.keys(depth1Condition).length === 0) return depth2Condition;
  return { AND: [depth1Condition, depth2Condition] };
}

/** 시·도 이름 뒤에 붙는 말 ("서울특별시"·"경기도"·"부산시" → 서울·경기·부산) */
const SIDO_TAIL = /(특별자치도|특별자치시|특별시|광역시|도|시)$/;

/**
 * 동네 이름이면서 케이크를 찾을 때 더 자주 쓰는 말(공주 케이크 = 프린세스, 진주 = 펄, 장수 = 오래 사시라는 뜻).
 * "공주시"처럼 시·군·구까지 적었을 때만 동네로 본다
 */
const CAKE_MOTIF_REGIONS = new Set(["공주", "진주", "양주", "화성", "장수", "수영"]);

/** 동네 표에 있는 시·군·구 이름과 줄인 이름("수원시"·"수원", "강남구"·"강남") — 긴 것부터 */
const REGION_NAMES: string[] = [
  ...new Set(
    STORE_REGION_DEPTHS.filter((g) => g.depth1.label !== "전국").flatMap((g) => [
      g.depth1.label,
      ...g.depth2
        .filter((d) => d.label !== ALL_REGION_VALUE)
        .flatMap((d) => d.searchKeywords as readonly string[])
        .flatMap((name) => (name.length > 2 ? [name, name.slice(0, -1)] : [name])),
    ]),
  ),
]
  .filter((name) => !CAKE_MOTIF_REGIONS.has(name))
  .sort((a, b) => b.length - a.length);

/** 붙여 쓴 말의 앞이 동네 이름이면 그 이름 ("수원떡케이크" → "수원"). 말 전체가 동네 이름이면 null */
export function regionNameAtStart(word: string): string | null {
  return REGION_NAMES.find((name) => word.length > name.length && word.startsWith(name)) ?? null;
}

/**
 * 검색어 속 한 말이 동네 이름일 때 그 동네 가게를 찾는 조건 ("수원" → 수원시, "장안구", "성수동", "경기도").
 * 동네 표에 없는 구·동도 주소에 그 이름이 낱말로 있으면 찾는다. 동네가 아닌 말은 주소에 나오지 않아 아무 가게도 걸리지 않는다
 */
export function buildStoreWhereForRegionWord(word: string): Prisma.StoreWhereInput | null {
  if (!/^[가-힣]{2,10}$/.test(word)) return null;
  if (CAKE_MOTIF_REGIONS.has(word)) return null;

  // "제주시"는 제주도 전체가 아니라 그 시
  const sidoBase = word === "제주시" ? word : word.replace(SIDO_TAIL, "");
  const sido = STORE_REGION_DEPTHS.find(
    ({ depth1: { label } }) =>
      label !== "전국" &&
      (label === word ||
        label === sidoBase ||
        SIDO_PREFIXES[label]?.some((prefix) => prefix.trim() === word)),
  );
  const conditions: Prisma.StoreWhereInput[] = [];
  const sidoCondition = sido ? addressStartsWithSidoCondition([sido.depth1.label]) : null;
  if (sidoCondition) conditions.push(sidoCondition);

  const sigungu = [
    ...(/[시군구]$/.test(word) ? [word] : []),
    `${word}시`,
    `${word}군`,
    `${word}구`,
  ];
  const sigunguCondition = addressHasWordCondition(sigungu);
  if (sigunguCondition) conditions.push(sigunguCondition);

  // 동은 "성수동2가"처럼 뒤가 더 붙기도 해서 낱말 머리로 본다
  const dong = [...(/[동읍면]$/.test(word) ? [word] : []), `${word}동`, `${word}읍`, `${word}면`];
  conditions.push(
    ...dong.flatMap((name) => [
      { address: { contains: ` ${name}`, mode: "insensitive" as const } },
      { roadAddress: { contains: ` ${name}`, mode: "insensitive" as const } },
    ]),
  );
  return { OR: conditions };
}
