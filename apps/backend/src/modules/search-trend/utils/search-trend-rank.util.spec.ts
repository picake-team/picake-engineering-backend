import { describe, expect, it } from "vitest";
import { addDaysToYmd } from "@apps/backend/modules/manual-order/utils/manual-order-date.util";
import {
  NAVER_SEARCH_TREND_API,
  SEARCH_TREND_ANCHOR,
  SEARCH_TREND_TUNING,
} from "@apps/backend/modules/search-trend/constants/search-trend.constants";
import {
  SEARCH_TREND_KEYWORD_GROUPS,
  type SearchTrendKeywordGroup,
} from "@apps/backend/modules/search-trend/constants/search-trend-keywords.constants";
import {
  buildSearchTrendRequestBody,
  buildSearchTrendResult,
  chunkSearchTrendGroups,
  latestValidDay,
  mergeNormalizedTrends,
  normalizeByAnchor,
  rankSearchTrends,
  searchTrendDateRange,
  windowMean,
  type NormalizedTrend,
} from "@apps/backend/modules/search-trend/utils/search-trend-rank.util";

const D = "2026-12-12";
const day = (offset: number) => addDaysToYmd(D, offset);
const group = (label: string): SearchTrendKeywordGroup => ({
  label,
  query: label,
  keywords: [label],
});

/** D-14..D 모두 기준이 있는 날 */
const validDays = (from = -14, to = 0) => {
  const days = new Set<string>();
  for (let offset = from; offset <= to; offset++) days.add(day(offset));
  return days;
};

/**
 * D-14..D-7은 p, D-6..D-1은 r, D는 y.
 * 전날(D-1) 순위: 최근 (p + 6r) / 7, 그 전 p. 오늘(D) 순위: 최근 (6r + y) / 7, 그 전 p
 */
const shapedSeries = (p: number, r: number, y: number) => {
  const values = new Map<string, number>();
  for (let offset = -14; offset <= -7; offset++) values.set(day(offset), p);
  for (let offset = -6; offset <= -1; offset++) values.set(day(offset), r);
  values.set(D, y);
  return values;
};

describe("searchTrendDateRange — 받아 올 기간", () => {
  it("끝은 한국 날짜로 어제, 시작은 그보다 21일 전", () => {
    expect(searchTrendDateRange("2026-12-13")).toEqual({
      startDate: "2026-11-21",
      endDate: "2026-12-12",
    });
    expect(searchTrendDateRange("2027-01-01")).toEqual({
      startDate: "2026-12-10",
      endDate: "2026-12-31",
    });
  });
});

describe("요청 나누기·본문", () => {
  it("묶음 4개씩, 요청마다 맨 앞에 기준 '케이크'", () => {
    const groups = ["a", "b", "c", "d", "e"].map(group);
    const batches = chunkSearchTrendGroups(groups, 4);
    expect(batches.map((batch) => batch.map((g) => g.label))).toEqual([
      ["a", "b", "c", "d"],
      ["e"],
    ]);
    expect(buildSearchTrendRequestBody(batches[1], "2026-11-21", D)).toEqual({
      startDate: "2026-11-21",
      endDate: D,
      timeUnit: "date",
      keywordGroups: [
        { groupName: "케이크", keywords: ["케이크"] },
        { groupName: "e", keywords: ["e"] },
      ],
    });
  });
});

describe("SEARCH_TREND_KEYWORD_GROUPS — 운영자가 고치는 목록", () => {
  it("60~80개, 이름이 겹치지 않고 기준 '케이크'와 같은 말이 없다", () => {
    expect(SEARCH_TREND_KEYWORD_GROUPS.length).toBeGreaterThanOrEqual(60);
    expect(SEARCH_TREND_KEYWORD_GROUPS.length).toBeLessThanOrEqual(80);
    const labels = SEARCH_TREND_KEYWORD_GROUPS.map((g) => g.label);
    expect(new Set(labels).size).toBe(labels.length);
    expect(labels).not.toContain(SEARCH_TREND_ANCHOR.groupName);
    const keywords = SEARCH_TREND_KEYWORD_GROUPS.flatMap((g) => g.keywords);
    expect(new Set(keywords).size).toBe(keywords.length);
    expect(keywords).not.toContain("케이크");
  });

  it("묶음마다 검색어 1~5개, 모두 '케이크'가 들어 있고 이름이 검색어에도 있다", () => {
    for (const g of SEARCH_TREND_KEYWORD_GROUPS) {
      expect(g.keywords.length).toBeGreaterThanOrEqual(1);
      expect(g.keywords.length).toBeLessThanOrEqual(NAVER_SEARCH_TREND_API.MAX_KEYWORDS_PER_GROUP);
      expect(g.keywords).toContain(g.label);
      expect(g.query.trim()).not.toBe("");
      for (const keyword of g.keywords) expect(keyword).toContain("케이크");
    }
  });

  it("요청 하나는 기준 포함 5묶음까지, 새로 받을 때 20번 안쪽", () => {
    const batches = chunkSearchTrendGroups(
      SEARCH_TREND_KEYWORD_GROUPS,
      SEARCH_TREND_TUNING.GROUPS_PER_REQUEST,
    );
    expect(batches.length).toBeLessThanOrEqual(20);
    for (const batch of batches) {
      expect(
        buildSearchTrendRequestBody(batch, "2026-11-21", D).keywordGroups.length,
      ).toBeLessThanOrEqual(NAVER_SEARCH_TREND_API.MAX_GROUPS_PER_REQUEST);
    }
  });
});

describe("normalizeByAnchor — 같은 날 '케이크' 대비 %", () => {
  it("기준으로 나누고(×100), 기준이 0인 날은 빼고, 값이 0이면 넣지 않는다", () => {
    const normalized = normalizeByAnchor({
      results: [
        {
          title: "케이크",
          data: [
            { period: day(-2), ratio: 100 },
            { period: day(-1), ratio: 50 },
            { period: D, ratio: 0 },
          ],
        },
        {
          title: "생일 케이크",
          data: [
            { period: day(-2), ratio: 10 },
            { period: day(-1), ratio: 10 },
            { period: D, ratio: 5 },
          ],
        },
        { title: "숫자 케이크", data: [{ period: day(-2), ratio: 0 }] },
      ],
    });
    expect([...normalized.validDays].sort()).toEqual([day(-2), day(-1)]);
    expect(Object.fromEntries(normalized.series.get("생일 케이크")!)).toEqual({
      [day(-2)]: 10,
      [day(-1)]: 20,
    });
    expect(normalized.series.get("숫자 케이크")!.size).toBe(0);
    expect(normalized.series.has("케이크")).toBe(false);
  });

  it("응답에 기준 묶음이 없으면 실패(지난 목록 유지)", () => {
    expect(() => normalizeByAnchor({ results: [{ title: "생일 케이크", data: [] }] })).toThrow(
      /anchor/,
    );
  });

  it("여러 요청을 합치면 기준이 모든 요청에 있던 날만 남는다", () => {
    const merged = mergeNormalizedTrends([
      { validDays: new Set([day(-1), D]), series: new Map([["a", new Map([[D, 1]])]]) },
      { validDays: new Set([D]), series: new Map([["b", new Map([[D, 2]])]]) },
    ]);
    expect([...merged.validDays]).toEqual([D]);
    expect([...merged.series.keys()]).toEqual(["a", "b"]);
  });
});

describe("windowMean — 구간 평균", () => {
  it("값이 없는 날은 0, 기준이 없는 날은 빼고 나눈다", () => {
    const values = new Map([
      [D, 6],
      [day(-1), 3],
    ]);
    // D-2는 기준이 있는데 값이 없음 → 0, D-3은 기준이 없음 → 뺌
    const days = new Set([D, day(-1), day(-2)]);
    expect(windowMean(values, days, D, 4)).toBe(3);
    expect(windowMean(undefined, days, D, 4)).toBe(0);
    expect(windowMean(values, new Set(), D, 4)).toBe(0);
  });
});

describe("rankSearchTrends — 오늘 순위", () => {
  const constant = (prev: number, recent: number) => shapedSeries(prev, recent, recent);

  it("늘어난 배율 큰 순, 같으면 최근이 큰 순. 최근이 1% 미만이거나 그 전이 0이면 뺀다", () => {
    const normalized: NormalizedTrend = {
      validDays: validDays(),
      series: new Map([
        ["둘배", constant(5, 10)],
        ["세배", constant(2, 6)],
        ["둘배작은", constant(4, 8)],
        ["작음", constant(0.2, 0.8)],
        ["새말", constant(0, 5)],
      ]),
    };
    const ranked = rankSearchTrends(
      ["둘배", "세배", "둘배작은", "작음", "새말", "없음"].map(group),
      normalized,
      D,
    );
    expect(ranked.map((t) => t.label)).toEqual(["세배", "둘배", "둘배작은"]);
    expect(ranked[0]).toMatchObject({ recent: 6, previous: 2, rise: 3 });
  });

  it("10개까지만", () => {
    const labels = Array.from({ length: 12 }, (_, i) => `k${i}`);
    const normalized: NormalizedTrend = {
      validDays: validDays(),
      series: new Map(labels.map((label, i) => [label, constant(1, 2 + i)])),
    };
    const ranked = rankSearchTrends(labels.map(group), normalized, D);
    expect(ranked).toHaveLength(10);
    expect(ranked[0].label).toBe("k11");
  });
});

describe("buildSearchTrendResult — 순위와 전날 대비", () => {
  const groups = ["꾸준", "오른", "새로", "내린", "느린"].map(group);
  const normalized: NormalizedTrend = {
    validDays: validDays(),
    series: new Map([
      // 오늘 10, 전날 8.71 → 둘 다 1위
      ["꾸준", shapedSeries(1, 10, 10)],
      // 오늘 4(2위), 전날 1.86(3위)
      ["오른", shapedSeries(1, 2, 16)],
      // 전날 최근 0.57%라 순위 밖 → 오늘 3.29(3위)
      ["새로", shapedSeries(1, 0.5, 20)],
      // 오늘 3(4위), 전날 2.71(2위)
      ["내린", shapedSeries(1, 3, 3)],
      // 오늘 1(5위), 전날 1(4위)
      ["느린", shapedSeries(2, 2, 2)],
    ]),
  };

  it("전날 10위 안에 없으면 new, 있으면 up·down·same", () => {
    expect(buildSearchTrendResult(groups, normalized, D)).toEqual({
      basedOn: D,
      items: [
        { rank: 1, label: "꾸준", query: "꾸준", change: "same" },
        { rank: 2, label: "오른", query: "오른", change: "up" },
        { rank: 3, label: "새로", query: "새로", change: "new" },
        { rank: 4, label: "내린", query: "내린", change: "down" },
        { rank: 5, label: "느린", query: "느린", change: "down" },
      ],
    });
  });

  it("전날 순위가 10위 밖이었으면 new", () => {
    const result = buildSearchTrendResult(groups, normalized, D, {
      minRecentShare: SEARCH_TREND_TUNING.MIN_RECENT_SHARE,
      limit: 2,
      windowDays: 7,
    });
    // 전날 상위 2개는 꾸준·내린 → 오른은 전날 3위라 new
    expect(result.items.map((item) => [item.label, item.change])).toEqual([
      ["꾸준", "same"],
      ["오른", "new"],
    ]);
  });

  it("어제 값이 아직 없으면 그 전날 기준", () => {
    const lagging: NormalizedTrend = { ...normalized, validDays: validDays(-14, -1) };
    expect(latestValidDay(lagging.validDays, D)).toBe(day(-1));
    expect(buildSearchTrendResult(groups, lagging, D).basedOn).toBe(day(-1));
  });

  it("기준 값이 하나도 없으면 빈 목록", () => {
    expect(buildSearchTrendResult(groups, { validDays: new Set(), series: new Map() }, D)).toEqual({
      basedOn: null,
      items: [],
    });
  });
});
