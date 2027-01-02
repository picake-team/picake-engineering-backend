import { Injectable } from "@nestjs/common";
import { SearchTrendService } from "@apps/backend/modules/search-trend/search-trend.service";
import { UpcomingTrendService } from "@apps/backend/modules/search-trend/upcoming-trend.service";
import { SellerTrendsResponseDto } from "@apps/backend/modules/statistics/seller/dto/seller-trend-statistics.dto";

/**
 * 통계 "유행" 탭·홈 "지금 뜨는 케이크"(기획 I-119).
 * 네이버 검색으로 만든 두 목록(곧 많이 찾을 · 지금 뜨는). 어느 스토어에서 봐도 같다.
 */
@Injectable()
export class SellerTrendStatisticsService {
  constructor(
    private readonly searchTrendService: SearchTrendService,
    private readonly upcomingTrendService: UpcomingTrendService,
  ) {}

  getTrends(): SellerTrendsResponseDto {
    const rising = this.searchTrendService.getTrends();
    return {
      upcoming: this.upcomingTrendService
        .getItems()
        .map(({ label, peakWeekStart }) => ({ label, peakWeekStart })),
      rising: {
        basedOn: rising.basedOn,
        items: rising.items.map(({ rank, label, change }) => ({ rank, label, change })),
      },
    };
  }
}
