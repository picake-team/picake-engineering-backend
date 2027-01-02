import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Post,
  Query,
  HttpCode,
  HttpStatus,
  Request,
} from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import { ApiTags, ApiOperation, ApiExtraModels } from "@nestjs/swagger";
import { StoreService } from "@apps/backend/modules/store/store.service";
import { Auth } from "@apps/backend/modules/auth/decorators/auth.decorator";
import { SwaggerResponse } from "@apps/backend/common/decorators/swagger-response.decorator";
import { createMessageObject } from "@apps/backend/common/utils/message.util";
import { AUDIENCE } from "@apps/backend/modules/auth/constants/auth.constants";
import {
  STORE_ERROR_MESSAGES,
  StoreSortBy,
} from "@apps/backend/modules/store/constants/store.constants";
import { LocationUsagePurpose } from "@apps/backend/infra/database/prisma/generated/client";
import { LocationUsageService } from "@apps/backend/modules/data-retention/services/location-usage.service";
import { StoreResponseDto } from "@apps/backend/modules/store/dto/store-detail.dto";
import {
  RefundCancellationPolicyDto,
  RefundRuleItemDto,
} from "@apps/backend/modules/store/dto/store-refund-cancellation-policy.dto";
import {
  GetStoresRequestDto,
  StoreListResponseDto,
} from "@apps/backend/modules/store/dto/store-list.dto";
import { JwtVerifiedPayload } from "@apps/backend/modules/auth/types/auth.types";
import { StoreRegionDepthsResponseDto } from "@apps/backend/modules/store/dto/store-region-list.dto";
import { StoreLinkStatsService } from "@apps/backend/modules/store/services/store-link-stats.service";
import { RecordStoreLinkVisitRequestDto } from "@apps/backend/modules/store/dto/store-link-stats.dto";
import { StoreVisitService } from "@apps/backend/modules/store/services/store-visit.service";
import { RecordStoreVisitRequestDto } from "@apps/backend/modules/store/dto/store-visit.dto";

/**
 * 스토어 관련 컨트롤러
 */
@ApiTags("스토어")
@ApiExtraModels(
  StoreResponseDto,
  StoreListResponseDto,
  StoreRegionDepthsResponseDto,
  RefundCancellationPolicyDto,
  RefundRuleItemDto,
)
@Controller(`${AUDIENCE.CONSUMER}/store`)
@Auth({ isOptionalPublic: true, audiences: ["consumer"] }) // 선택적 인증(비로그인 사용자도 접근 가능) - 구매자 JWT(aud: user)만 허용
export class ConsumerStoreController {
  constructor(
    private readonly storeService: StoreService,
    private readonly storeLinkStatsService: StoreLinkStatsService,
    private readonly storeVisitService: StoreVisitService,
    private readonly locationUsage: LocationUsageService,
  ) {}

  /**
   * 스토어 지역 depth 정보 조회 API
   *
   * - 응답: 시/도(1depth)별로 그룹화된 구/군(2depth) 목록과 해당 지역에 포함된 스토어 수를 반환합니다.
   *   스토어/상품 목록 조회 시 regions 쿼리 파라미터(예: "서울:전지역,인천:강화군,인천:옹진군")를 생성할 때 사용합니다.
   */
  @Get("regions")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "스토어 지역 depth 정보 조회",
    description:
      "시/도(1depth) 및 구/군(2depth) 지역 정보를 계층 구조로 반환합니다. " +
      "각 1depth·2depth에는 표시용 label, 주소 매칭용 searchKeywords, 해당 지역 스토어 수(storeCount)가 포함됩니다. " +
      "프론트에서는 이 데이터로 지역 필터 메뉴를 만들고, 선택한 지역의 searchKeywords로 스토어/상품 목록 API의 regions 파라미터를 조합해 보내면 됩니다." +
      "예시: '전지역', '전지역:전지역', '서울:전지역', '서울:전지역,경기:수원시', '경기:수원시,인천:강화군,인천:옹진군'",
  })
  @SwaggerResponse(200, { dataDto: StoreRegionDepthsResponseDto })
  async getStoreRegions() {
    return await this.storeService.getStoreRegions();
  }

  /**
   * 스토어 목록 조회 API
   * 검색어, 정렬, 페이지네이션을 지원합니다. 로그인한 사용자의 경우 각 스토어의 좋아요 여부(isLiked)도 반환됩니다.
   */
  @Get()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "스토어 목록 조회",
    description:
      "스토어명 검색, 정렬, 페이지네이션을 지원하는 스토어 목록을 조회합니다. 로그인한 사용자의 경우 각 스토어의 좋아요 여부(isLiked)도 함께 반환됩니다.",
  })
  @SwaggerResponse(200, { dataDto: StoreListResponseDto })
  async getStores(
    @Query() query: GetStoresRequestDto,
    @Request() req: { user?: JwtVerifiedPayload },
  ) {
    if (query.sortBy === StoreSortBy.DISTANCE && query.page === 1) {
      void this.locationUsage.record(req.user?.sub, LocationUsagePurpose.NEARBY_SORT);
    }
    return await this.storeService.getStoresForUser(query, req.user);
  }

  /**
   * 스토어 상세 조회 API
   * 특정 스토어의 상세 정보를 조회합니다.
   * 로그인한 사용자의 경우 해당 스토어의 좋아요 여부(isLiked)도 함께 반환됩니다.
   */
  @Get(":id")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "스토어 상세 조회",
    description:
      "특정 스토어의 상세 정보를 조회합니다. 로그인한 사용자의 경우 해당 스토어의 좋아요 여부(isLiked)도 함께 반환됩니다.",
  })
  @SwaggerResponse(200, { dataDto: StoreResponseDto })
  @SwaggerResponse(404, { dataExample: createMessageObject(STORE_ERROR_MESSAGES.NOT_FOUND) })
  async getStoreDetail(@Param("id") id: string, @Request() req: { user?: JwtVerifiedPayload }) {
    return await this.storeService.getStoreByIdForUser(id, req.user);
  }

  /**
   * 링크 방문 남기기 API (기획 I-45 링크 효과)
   * 사장님이 보낸 가게·상품 링크(?from=link)로 손님 웹이 열리면 부른다. 로그인 없이 부르고 계정과 잇지 않는다.
   */
  @Post(":id/link-visits")
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @ApiOperation({
    summary: "링크 방문 남기기",
    description:
      "사장님이 보낸 가게·상품 링크(?from=link)로 들어온 손님 기기를 남깁니다. 기기 임의 값(UUID)만 받고 계정과 잇지 않습니다. 같은 기기는 가게마다 한 번만 세고 마지막 방문 시각만 바꿉니다.",
  })
  @SwaggerResponse(200, { dataExample: { id: "cmwaqqby400021yrymi335nkb" } })
  @SwaggerResponse(404, { dataExample: createMessageObject(STORE_ERROR_MESSAGES.NOT_FOUND) })
  async recordLinkVisit(@Param("id") id: string, @Body() body: RecordStoreLinkVisitRequestDto) {
    await this.storeLinkStatsService.recordVisit(id, body.visitorKey);
    return { id };
  }

  /**
   * 손님이 스토어·상품 화면에서 한 일 남기기 API (기획 I-119 사장님 통계)
   * 로그인한 손님이면 사장님 본인인지만 견주고(본인이면 세지 않음) 계정은 저장하지 않는다.
   */
  @Post(":id/visits")
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @ApiOperation({
    summary: "스토어 방문·조회 남기기",
    description:
      "손님이 스토어·상품 화면을 열거나 예약·견적·문의를 누른 것을 남깁니다. 기기 임의 값(UUID)만 받아 스토어마다 다르게 바꿔 저장하고 계정과 잇지 않습니다. 같은 기기가 30분 안에 같은 일을 또 하면 한 번만 세고, 사장님 본인·검색 로봇은 세지 않습니다(응답은 같음).",
  })
  @SwaggerResponse(200, { dataExample: { id: "cmwaqqby400021yrymi335nkb" } })
  @SwaggerResponse(404, { dataExample: createMessageObject(STORE_ERROR_MESSAGES.NOT_FOUND) })
  async recordVisit(
    @Param("id") id: string,
    @Body() body: RecordStoreVisitRequestDto,
    @Headers("user-agent") userAgent: string | undefined,
    @Request() req: { user?: JwtVerifiedPayload },
  ) {
    await this.storeVisitService.recordVisit(id, body, { consumerId: req.user?.sub, userAgent });
    return { id };
  }
}
