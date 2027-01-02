import { describe, expect, it } from "vitest";
import { cake } from "@apps/backend/modules/search-trend/constants/search-trend-keywords.constants";
import { UPCOMING_TREND_KEYWORD_GROUPS } from "@apps/backend/modules/search-trend/constants/upcoming-trend.constants";
import { NAVER_SEARCH_TREND_API } from "@apps/backend/modules/search-trend/constants/search-trend.constants";
import type { NaverSearchTrendResponse } from "@apps/backend/modules/search-trend/utils/naver-search-trend.util";
import {
  buildUpcomingTrends,
  sharesOfUsualDay,
  upcomingTrendDateRange,
} from "@apps/backend/modules/search-trend/utils/upcoming-trend.util";
import { shiftYmd } from "@apps/backend/modules/statistics/common/utils/statistics-datetime.util";

/** 토요일. 이번 주는 2026-12-28(월) ~ 2027-01-03(일) */
const TODAY = "2027-01-02";

/** 날마다 usual만큼 찾다가 from ~ to에는 peak만큼 찾은 말 */
function searches(usual: number, peak: number, from: string, to: string): Map<string, number> {
  const values = new Map<string, number>();
  for (let day = "2025-10-01"; day <= "2030-12-31"; day = shiftYmd(day, 1)) {
    values.set(day, day >= from && day <= to ? peak : usual);
  }
  return values;
}
const build = (shares: Record<string, Map<string, number>>, today = TODAY) =>
  buildUpcomingTrends(UPCOMING_TREND_KEYWORD_GROUPS, new Map(Object.entries(shares)), today);

describe("upcomingTrendDateRange", () => {
  it("이번 주 월요일부터 13주 뒤 일요일까지의 작년 날짜에 앞뒤 21일을 더한다", () => {
    // 2026-12-28 → 2025-12-28, 2027-04-04 → 2026-04-04
    expect(upcomingTrendDateRange(TODAY)).toEqual({
      startDate: "2025-12-07",
      endDate: "2026-04-25",
    });
  });

  it("2월 29일의 작년은 28일이고, 어느 날 물어도 끝은 어제보다 앞이다", () => {
    // 2028-02-29가 마지막 주에 든다: 월요일 2027-11-29 + 13주 = 2028-02-28(월) ~ 03-05
    expect(upcomingTrendDateRange("2027-11-30").endDate).toBe("2027-03-26");
    // 이번 주가 2028-02-28(월)이면 작년 2027-02-28부터
    expect(upcomingTrendDateRange("2028-02-29").startDate).toBe("2027-02-07");
    for (let day = "2027-01-01"; day <= "2028-12-31"; day = shiftYmd(day, 1)) {
      expect(upcomingTrendDateRange(day).endDate < shiftYmd(day, -1)).toBe(true);
    }
  });
});

describe("sharesOfUsualDay", () => {
  const response = (scale: number): NaverSearchTrendResponse => ({
    results: [
      {
        title: "케이크",
        // 크리스마스에 열 배로 튀어도 보통 날(가운데 값)은 10
        data: [10, 10, 100, 10, 12].map((ratio, i) => ({
          period: `2025-12-2${i + 3}`,
          ratio: ratio * scale,
        })),
      },
      { title: "레터링 케이크", data: [{ period: "2025-12-23", ratio: 5 * scale }] },
    ],
  });

  it("보통 날 '케이크' 검색의 몇 %인지로 바꿔, 요청마다 다른 눈금을 맞춘다", () => {
    for (const scale of [1, 0.37]) {
      const shares = sharesOfUsualDay(response(scale));
      expect([...shares.keys()]).toEqual(["레터링 케이크"]);
      expect(shares.get("레터링 케이크")?.get("2025-12-23")).toBeCloseTo(50);
    }
  });

  it("기준 값이 하나도 없으면 받기에 실패한 것으로 본다", () => {
    expect(() => sharesOfUsualDay({ results: [{ title: "케이크", data: [] }] })).toThrow("케이크");
    expect(() => sharesOfUsualDay({ results: [] })).toThrow("케이크");
  });
});

describe("buildUpcomingTrends", () => {
  it("날짜가 정해진 날은 작년 같은 날짜가 든 주로 알린다", () => {
    expect(build({ "발렌타인 케이크": searches(0.5, 12, "2026-02-10", "2026-02-14") })).toEqual([
      // 2027-02-10(수) ~ 14(일)이 든 주
      { label: "발렌타인 케이크", query: "발렌타인 케이크", peakWeekStart: "2027-02-08" },
    ]);
  });

  it("설날은 명절까지 남은 날로 견준다(2026년은 2월 17일, 2027년은 2월 7일)", () => {
    // 작년 설날 전날까지 닷새. 같은 날짜로 견주면 올해 설날이 지난 2월 둘째 주라고 잘못 알린다
    const seollal = searches(0.1, 9, "2026-02-12", "2026-02-16");
    expect(build({ "설날 떡케이크": seollal })).toEqual([
      { label: "설날 떡케이크", query: "설날 케이크", peakWeekStart: "2027-02-01" },
    ]);
    // 그 주가 되면 더는 "곧"이 아니고, 지나면 다음 해 설날을 본다
    expect(build({ "설날 떡케이크": seollal }, "2027-02-01")).toEqual([]);
    expect(build({ "설날 떡케이크": seollal }, "2027-02-08")).toEqual([]);
  });

  it("명절 날짜를 모르는 해가 되면 그 말만 뺀다", () => {
    const shares = {
      "설날 떡케이크": searches(0.1, 9, "2030-01-28", "2030-02-02"),
      "졸업 케이크": searches(0.5, 9, "2030-02-01", "2030-02-10"),
    };
    expect(build(shares, "2030-12-20").map((item) => item.label)).toEqual(["졸업 케이크"]);
  });

  it("늘 비슷한 말·거의 안 찾는 말·이미 꼭대기인 말·값이 없는 말은 뺀다", () => {
    expect(
      build({
        "생일 케이크": searches(30, 40, "2026-02-01", "2026-02-07"),
        "입체 케이크": searches(0.01, 0.2, "2026-02-01", "2026-02-07"),
        "신년 케이크": searches(0.5, 20, "2025-12-28", "2026-01-03"),
        "쌀 케이크": new Map(),
      }),
    ).toEqual([]);
  });

  it("열 주 뒤까지만 알린다. 그보다 뒤가 꼭대기면 가까워졌을 때 알린다", () => {
    // 3월 13일이 든 주(2027-03-08)는 열째 주, 4월 첫 주는 열넷째 주
    const whiteday = { "화이트데이 케이크": searches(0.2, 8, "2026-03-10", "2026-03-13") };
    expect(build(whiteday)[0]?.peakWeekStart).toBe("2027-03-08");
    const blossom = { "벚꽃 케이크": searches(0.2, 8, "2026-03-30", "2026-04-04") };
    expect(build(blossom)).toEqual([]);
    expect(build(blossom, "2027-02-01")[0]?.peakWeekStart).toBe("2027-03-29");
  });

  it("많이 느는 다섯을 고르고, 꼭대기가 먼저 오는 순으로 보인다", () => {
    const week = (gain: number, from: string) => searches(1, 1 + gain, from, shiftYmd(from, 6));
    expect(
      build({
        "화이트데이 케이크": week(6, "2026-03-08"),
        "딸기 케이크": week(5, "2026-02-01"),
        "졸업 케이크": week(9, "2026-02-08"),
        "발렌타인 케이크": week(12, "2026-02-08"),
        "입학 케이크": week(4, "2026-03-01"),
        "초코 케이크": week(3, "2026-01-11"),
      }).map((item) => item.label),
    ).toEqual([
      "딸기 케이크",
      "발렌타인 케이크",
      "졸업 케이크",
      "입학 케이크",
      "화이트데이 케이크",
    ]);
  });
});

describe("UPCOMING_TREND_KEYWORD_GROUPS", () => {
  it("이름이 겹치지 않고, 한 묶음은 검색어 다섯 개까지다", () => {
    const labels = UPCOMING_TREND_KEYWORD_GROUPS.map((group) => group.label);
    expect(new Set(labels).size).toBe(labels.length);
    expect(labels).toContain(cake("입학").label);
    for (const { keywords } of UPCOMING_TREND_KEYWORD_GROUPS) {
      expect(keywords.length).toBeLessThanOrEqual(NAVER_SEARCH_TREND_API.MAX_KEYWORDS_PER_GROUP);
      expect(new Set(keywords).size).toBe(keywords.length);
    }
  });
});
