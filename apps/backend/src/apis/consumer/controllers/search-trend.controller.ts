import { Controller, Get, HttpCode, HttpStatus } from "@nestjs/common";
import { ApiExtraModels, ApiOperation, ApiTags } from "@nestjs/swagger";
import { Auth } from "@apps/backend/modules/auth/decorators/auth.decorator";
import { SwaggerResponse } from "@apps/backend/common/decorators/swagger-response.decorator";
import { AUDIENCE } from "@apps/backend/modules/auth/constants/auth.constants";
import { SearchTrendService } from "@apps/backend/modules/search-trend/search-trend.service";
import { SearchTrendResponseDto } from "@apps/backend/modules/search-trend/dto/search-trend.dto";

/**
 * 구매자 요즘 뜨는 검색어 컨트롤러
 */
@ApiTags("요즘 뜨는 검색어")
@ApiExtraModels(SearchTrendResponseDto)
@Controller(`${AUDIENCE.CONSUMER}/search-trends`)
@Auth({ isPublic: true })
export class ConsumerSearchTrendController {
  constructor(private readonly searchTrendService: SearchTrendService) {}

  /**
   * 요즘 뜨는 검색어 조회 API
   */
  @Get()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "요즘 뜨는 검색어",
    description:
      "네이버 검색어 트렌드로 매긴 케이크 검색어 10위까지(최근 7일이 그 전 7일보다 많이 는 순). 서버가 6시간마다·날짜가 바뀌면 새로 받는다. 키가 없거나 아직 받지 못했으면 `{ basedOn: null, items: [] }`. (비로그인 접근 가능)",
  })
  @SwaggerResponse(200, { dataDto: SearchTrendResponseDto })
  list() {
    return this.searchTrendService.getTrends();
  }
}
