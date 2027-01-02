import { describe, expect, it } from "vitest";

import type { SearchTrendService } from "@apps/backend/modules/search-trend/search-trend.service";
import type { UpcomingTrendService } from "@apps/backend/modules/search-trend/upcoming-trend.service";
import type { UpcomingTrendItem } from "@apps/backend/modules/search-trend/utils/upcoming-trend.util";
import type { SearchTrendResult } from "@apps/backend/modules/search-trend/utils/search-trend-rank.util";
import { SellerTrendStatisticsService } from "@apps/backend/modules/statistics/seller/services/seller-trend-statistics.service";

function trendsOf(upcoming: UpcomingTrendItem[], rising: SearchTrendResult) {
  return new SellerTrendStatisticsService(
    { getTrends: () => rising } as unknown as SearchTrendService,
    { getItems: () => upcoming } as unknown as UpcomingTrendService,
  ).getTrends();
}

describe("SellerTrendStatisticsService", () => {
  it("두 목록에서 화면에 보이는 것만 준다", () => {
    expect(
      trendsOf([{ label: "설날 떡케이크", query: "설날 케이크", peakWeekStart: "2027-02-01" }], {
        basedOn: "2027-01-01",
        items: [{ rank: 1, label: "딸기 케이크", query: "딸기 케이크", change: "new" }],
      }),
    ).toEqual({
      upcoming: [{ label: "설날 떡케이크", peakWeekStart: "2027-02-01" }],
      rising: {
        basedOn: "2027-01-01",
        items: [{ rank: 1, label: "딸기 케이크", change: "new" }],
      },
    });
  });

  it("네이버에서 받은 것이 없으면 빈 목록", () => {
    expect(trendsOf([], { basedOn: null, items: [] })).toEqual({
      upcoming: [],
      rising: { basedOn: null, items: [] },
    });
  });
});
