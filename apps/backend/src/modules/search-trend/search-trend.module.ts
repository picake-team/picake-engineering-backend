import { Module } from "@nestjs/common";
import { SearchTrendService } from "@apps/backend/modules/search-trend/search-trend.service";
import { UpcomingTrendService } from "@apps/backend/modules/search-trend/upcoming-trend.service";

/**
 * 네이버 데이터랩 검색어 트렌드 모듈(DB 없음)
 *
 * - `SearchTrendService` — 요즘 뜨는 검색어(손님 홈·검색, 사장님 통계 "유행" 탭)
 * - `UpcomingTrendService` — 곧 많이 찾을 케이크(사장님 통계 "유행" 탭)
 */
@Module({
  providers: [SearchTrendService, UpcomingTrendService],
  exports: [SearchTrendService, UpcomingTrendService],
})
export class SearchTrendModule {}
