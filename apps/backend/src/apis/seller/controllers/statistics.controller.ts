import { Controller, Get, HttpCode, HttpStatus, Query, Request } from "@nestjs/common";
import { ApiTags, ApiOperation, ApiExtraModels } from "@nestjs/swagger";
import { Auth } from "@apps/backend/modules/auth/decorators/auth.decorator";
import { AllowActAs } from "@apps/backend/modules/auth/decorators/allow-act-as.decorator";
import { SwaggerResponse } from "@apps/backend/common/decorators/swagger-response.decorator";
import { SwaggerAuthResponses } from "@apps/backend/common/decorators/swagger-auth-responses.decorator";
import { JwtVerifiedPayload } from "@apps/backend/modules/auth/types/auth.types";
import { AUDIENCE } from "@apps/backend/modules/auth/constants/auth.constants";
import {
  SellerOrderStatisticsOverviewRequestDto,
  SellerOrderStatisticsOverviewResponseDto,
} from "@apps/backend/modules/statistics/seller/dto/seller-order-statistics-overview.dto";
import { SellerOrderInsightsResponseDto } from "@apps/backend/modules/statistics/seller/dto/seller-order-insights.dto";
import { SellerTrendsResponseDto } from "@apps/backend/modules/statistics/seller/dto/seller-trend-statistics.dto";
import {
  SellerVisitorOverviewResponseDto,
  SellerVisitorSummaryResponseDto,
} from "@apps/backend/modules/statistics/seller/dto/seller-visitor-statistics.dto";
import { SellerOrderInsightsService } from "@apps/backend/modules/statistics/seller/services/seller-order-insights.service";
import { SellerOrderStatisticsService } from "@apps/backend/modules/statistics/seller/services/seller-order-statistics.service";
import { SellerTrendStatisticsService } from "@apps/backend/modules/statistics/seller/services/seller-trend-statistics.service";
import { SellerVisitorStatisticsService } from "@apps/backend/modules/statistics/seller/services/seller-visitor-statistics.service";
import { createMessageObject } from "@apps/backend/common/utils/message.util";
import { ORDER_ERROR_MESSAGES } from "@apps/backend/modules/order/constants/order.constants";
import { STORE_ERROR_MESSAGES } from "@apps/backend/modules/store/constants/store.constants";

/**
 * 판매자 통계 API
 *
 * 주문·상품 등 도메인별 통계 엔드포인트를 `/seller/statistics/...` 아래에 둡니다.
 */
@ApiTags("통계")
@ApiExtraModels(
  SellerOrderStatisticsOverviewResponseDto,
  SellerOrderInsightsResponseDto,
  SellerVisitorOverviewResponseDto,
  SellerVisitorSummaryResponseDto,
  SellerTrendsResponseDto,
)
@Controller(`${AUDIENCE.SELLER}/statistics`)
@Auth({ isPublic: false, audiences: ["seller"] }) // 판매자 JWT(aud: seller)만 허용
export class SellerStatisticsController {
  constructor(
    private readonly orderStatisticsService: SellerOrderStatisticsService,
    private readonly orderInsightsService: SellerOrderInsightsService,
    private readonly visitorStatisticsService: SellerVisitorStatisticsService,
    private readonly trendStatisticsService: SellerTrendStatisticsService,
  ) {}

  /**
   * 스토어 주문 통계(기간별 요약·상품 랭킹·요일·시간대)
   * 픽업 완료(PICKUP_COMPLETED) 주문만 집계합니다.
   */
  @AllowActAs()
  @Get("orders/overview")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "(로그인 필요) 스토어 주문 통계 개요",
    description:
      "storeId·startDate·endDate(YYYY-MM-DD, Asia/Seoul) 기준으로, 주문 접수 시각(created_at)이 해당 구간에 있으면서 상태가 픽업 완료(PICKUP_COMPLETED)인 주문만 집계합니다. 총 매출·건수, 상품 랭킹, 요일·시간대(접수 시각 기준), 요일·시간대(픽업 예정일시 pickup_date 기준, null 픽업일 제외)를 반환합니다.",
  })
  @SwaggerResponse(200, { dataDto: SellerOrderStatisticsOverviewResponseDto })
  @SwaggerAuthResponses()
  @SwaggerResponse(403, {
    dataExample: createMessageObject(ORDER_ERROR_MESSAGES.STORE_NOT_OWNED),
  })
  async getOrderOverview(
    @Query() query: SellerOrderStatisticsOverviewRequestDto,
    @Request() req: { user: JwtVerifiedPayload },
  ) {
    return await this.orderStatisticsService.getOverview(query, req.user);
  }

  /** 주문 탭에 더한 묶음: 많이 고른 크기·맛, 며칠 전에 예약하는지, 다시 온 손님, 견적, 취소한 이유 (기획 I-119) */
  @AllowActAs()
  @Get("orders/insights")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "(로그인 필요) 스토어 주문 통계 더 보기",
    description:
      "storeId·startDate·endDate(YYYY-MM-DD, Asia/Seoul) 기준으로, 주문받은 날이 기간 안인 주문에서 많이 고른 크기·옵션, 픽업 며칠 전에 예약했는지, 다시 온 손님(픽업 완료 주문), 취소한 이유(취소된 주문)와 그 기간에 받은 견적 요청이 어디까지 갔는지를 반환합니다.",
  })
  @SwaggerResponse(200, { dataDto: SellerOrderInsightsResponseDto })
  @SwaggerAuthResponses()
  @SwaggerResponse(403, { dataExample: createMessageObject(STORE_ERROR_MESSAGES.FORBIDDEN) })
  async getOrderInsights(
    @Query() query: SellerOrderStatisticsOverviewRequestDto,
    @Request() req: { user: JwtVerifiedPayload },
  ) {
    return await this.orderInsightsService.getInsights(query, req.user);
  }

  /** 손님 탭: 방문한 손님·상품 조회·좋아요·예약 신청, 예약까지, 많이 본 상품, 어디서 왔는지, 문의 (기획 I-119) */
  @AllowActAs()
  @Get("visitors/overview")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "(로그인 필요) 스토어 방문 통계 개요",
    description:
      "storeId·startDate·endDate(YYYY-MM-DD, Asia/Seoul) 기간의 방문한 손님·상품 조회·새 좋아요·예약 신청 수와 바로 앞 같은 길이 기간의 수, 날짜·요일·시간대별 방문한 손님, 예약까지 간 손님, 많이 본 상품, 어디서 왔는지, 문의한 손님을 반환합니다. 같은 기기는 한 번만 세고 사장님 본인·검색 로봇은 세지 않습니다.",
  })
  @SwaggerResponse(200, { dataDto: SellerVisitorOverviewResponseDto })
  @SwaggerAuthResponses()
  @SwaggerResponse(403, { dataExample: createMessageObject(STORE_ERROR_MESSAGES.FORBIDDEN) })
  async getVisitorOverview(
    @Query() query: SellerOrderStatisticsOverviewRequestDto,
    @Request() req: { user: JwtVerifiedPayload },
  ) {
    return await this.visitorStatisticsService.getOverview(query, req.user);
  }

  /** 홈 "이번 주 통계" 한 줄 (기획 I-119) */
  @AllowActAs()
  @Get("visitors/summary")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "(로그인 필요) 스토어 방문 통계 요약",
    description:
      "storeId·startDate·endDate(YYYY-MM-DD, Asia/Seoul) 기간의 방문한 손님·상품 조회·새 좋아요 수만 반환합니다.",
  })
  @SwaggerResponse(200, { dataDto: SellerVisitorSummaryResponseDto })
  @SwaggerAuthResponses()
  @SwaggerResponse(403, { dataExample: createMessageObject(STORE_ERROR_MESSAGES.FORBIDDEN) })
  async getVisitorSummary(
    @Query() query: SellerOrderStatisticsOverviewRequestDto,
    @Request() req: { user: JwtVerifiedPayload },
  ) {
    return await this.visitorStatisticsService.getSummary(query, req.user);
  }

  /** 유행 탭·홈 "지금 뜨는 케이크" (기획 I-119) */
  @AllowActAs()
  @Get("trends")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "(로그인 필요) 곧 많이 찾을 케이크·지금 뜨는 케이크",
    description:
      "네이버 검색으로 만든 두 목록입니다. 곧 많이 찾을 케이크는 작년 이맘때부터의 검색에서 다음 주 ~ 열 주 뒤에 가장 많이 찾은 말이고, 지금 뜨는 케이크는 손님 화면의 요즘 뜨는 검색어와 같은 순위입니다. 아직 받지 못했으면 빈 목록입니다.",
  })
  @SwaggerResponse(200, { dataDto: SellerTrendsResponseDto })
  @SwaggerAuthResponses()
  getTrends() {
    return this.trendStatisticsService.getTrends();
  }
}
