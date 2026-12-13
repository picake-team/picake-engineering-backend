import { Module } from "@nestjs/common";
import { SearchTrendService } from "@apps/backend/modules/search-trend/search-trend.service";

/**
 * 요즘 뜨는 검색어 모듈(네이버 데이터랩 검색어 트렌드, DB 없음)
 */
@Module({
  providers: [SearchTrendService],
  exports: [SearchTrendService],
})
export class SearchTrendModule {}
