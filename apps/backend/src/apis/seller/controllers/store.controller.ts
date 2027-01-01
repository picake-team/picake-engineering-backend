import {
  Controller,
  Post,
  Get,
  Put,
  Delete,
  Body,
  HttpCode,
  HttpStatus,
  Request,
  Param,
  Query,
} from "@nestjs/common";
import { ApiTags, ApiOperation, ApiExtraModels } from "@nestjs/swagger";
import { Throttle } from "@nestjs/throttler";
import { ThrottleMessage } from "@apps/backend/common/decorators/throttle-message.decorator";
import {
  BUSINESS_CHECK_THROTTLE,
  BUSINESS_CHECK_TOO_FAST,
} from "@apps/backend/modules/business/constants/business.contants";
import { StoreNaverPlaceService } from "@apps/backend/modules/store/services/store-naver-place.service";
import { StoreLinkStatsService } from "@apps/backend/modules/store/services/store-link-stats.service";
import { StoreDemoService } from "@apps/backend/modules/store/services/store-demo.service";
import { StoreLinkStatsResponseDto } from "@apps/backend/modules/store/dto/store-link-stats.dto";
import {
  ConnectNaverPlaceRequestDto,
  NaverPlacePreviewResponseDto,
} from "@apps/backend/modules/naver-place/dto/naver-place-preview.dto";
import { NAVER_PLACE_ERROR_MESSAGES } from "@apps/backend/modules/naver-place/constants/naver-place.constants";
import { StoreService } from "@apps/backend/modules/store/store.service";
import { Auth } from "@apps/backend/modules/auth/decorators/auth.decorator";
import { AllowActAs } from "@apps/backend/modules/auth/decorators/allow-act-as.decorator";
import { SwaggerResponse } from "@apps/backend/common/decorators/swagger-response.decorator";
import { SwaggerAuthResponses } from "@apps/backend/common/decorators/swagger-auth-responses.decorator";
import {
  CreateStoreRequestDto,
  CreateStoreResponseDto,
} from "@apps/backend/modules/store/dto/store-create.dto";
import {
  UpdateStoreRequestDto,
  UpdateStoreResponseDto,
} from "@apps/backend/modules/store/dto/store-update.dto";
import {
  UpdateStoreProductGuideRequestDto,
  UpdateStoreProductGuideResponseDto,
} from "@apps/backend/modules/store/dto/store-product-guide.dto";
import { createMessageObject } from "@apps/backend/common/utils/message.util";
import { AUDIENCE } from "@apps/backend/modules/auth/constants/auth.constants";
import {
  NTS_API_ERROR_MESSAGES,
  KFTC_API_ERROR_MESSAGES,
} from "@apps/backend/modules/business/constants/business.contants";
import { JwtVerifiedPayload } from "@apps/backend/modules/auth/types/auth.types";
import { STORE_ERROR_MESSAGES } from "@apps/backend/modules/store/constants/store.constants";
import {
  GetSellerStoresRequestDto,
  StoreListResponseDto,
} from "@apps/backend/modules/store/dto/store-list.dto";
import { StoreResponseDto } from "@apps/backend/modules/store/dto/store-detail.dto";
import {
  StoreBusinessCalendarDto,
  UpdateStoreBusinessCalendarResponseDto,
} from "@apps/backend/modules/store/dto/store-business-calendar.dto";
import {
  RefundCancellationPolicyDto,
  RefundRuleItemDto,
} from "@apps/backend/modules/store/dto/store-refund-cancellation-policy.dto";

/**
 * 스토어 관련 컨트롤러
 */
@ApiTags("스토어")
@ApiExtraModels(
  CreateStoreResponseDto,
  UpdateStoreResponseDto,
  UpdateStoreProductGuideResponseDto,
  StoreListResponseDto,
  StoreResponseDto,
  StoreBusinessCalendarDto,
  UpdateStoreBusinessCalendarResponseDto,
  RefundCancellationPolicyDto,
  RefundRuleItemDto,
  StoreLinkStatsResponseDto,
)
@Controller(`${AUDIENCE.SELLER}/store`)
@Auth({ isPublic: false, audiences: ["seller"] }) // 판매자 JWT(aud: seller)만 허용
export class SellerStoreController {
  constructor(
    private readonly storeService: StoreService,
    private readonly storeNaverPlaceService: StoreNaverPlaceService,
    private readonly storeLinkStatsService: StoreLinkStatsService,
    private readonly storeDemoService: StoreDemoService,
  ) {}

  /**
   * 스토어 생성 API (3단계)
   * 1단계, 2단계의 요청 파라미터를 재검증하고 스토어를 생성합니다.
   */
  @Post("/create")
  @HttpCode(HttpStatus.CREATED)
  // 만들 때도 사업자 확인 두 API를 다시 부른다 — 확인 경로와 같은 한도(12-23 검토)
  @Throttle({ default: BUSINESS_CHECK_THROTTLE })
  @ThrottleMessage(BUSINESS_CHECK_TOO_FAST)
  @ApiOperation({
    summary: "(로그인 필요) 스토어 생성 (3단계)",
    description:
      "1단계(사업자등록번호 진위확인)와 2단계(통신판매사업자 등록상세 조회)의 요청 파라미터를 재검증하고 스토어를 생성합니다. \n1단계 사업자등록번호는 2단계 사업자등록번호와 같아야 합니다. \n같은 사업자등록번호와 인허가관리번호(통신판매사업자 신고번호) 조합으로 이미 스토어가 존재하면 오류가 발생합니다.",
  })
  @SwaggerResponse(201, { dataDto: CreateStoreResponseDto })
  // 사업자등록번호 진위확인 API 오류 응답
  @SwaggerResponse(400, {
    dataExample: createMessageObject(NTS_API_ERROR_MESSAGES.BUSINESS_STATUS_INACTIVE),
  })
  @SwaggerResponse(400, { dataExample: createMessageObject(NTS_API_ERROR_MESSAGES.HTTP_ERROR) })
  @SwaggerResponse(400, { dataExample: createMessageObject(NTS_API_ERROR_MESSAGES.INTERNAL_ERROR) })
  @SwaggerResponse(400, {
    dataExample: createMessageObject(NTS_API_ERROR_MESSAGES.TOO_LARGE_REQUEST),
  })
  @SwaggerResponse(400, {
    dataExample: createMessageObject(NTS_API_ERROR_MESSAGES.REQUEST_DATA_MALFORMED),
  })
  @SwaggerResponse(400, {
    dataExample: createMessageObject(NTS_API_ERROR_MESSAGES.BAD_JSON_REQUEST),
  })
  // 통신판매사업자 등록상세 조회 API 오류 응답
  @SwaggerResponse(400, { dataExample: createMessageObject(KFTC_API_ERROR_MESSAGES["01"]) })
  @SwaggerResponse(400, { dataExample: createMessageObject(KFTC_API_ERROR_MESSAGES["02"]) })
  @SwaggerResponse(400, { dataExample: createMessageObject(KFTC_API_ERROR_MESSAGES["03"]) })
  @SwaggerResponse(400, { dataExample: createMessageObject(KFTC_API_ERROR_MESSAGES["04"]) })
  @SwaggerResponse(400, { dataExample: createMessageObject(KFTC_API_ERROR_MESSAGES["05"]) })
  @SwaggerResponse(400, { dataExample: createMessageObject(KFTC_API_ERROR_MESSAGES["10"]) })
  @SwaggerResponse(400, { dataExample: createMessageObject(KFTC_API_ERROR_MESSAGES["11"]) })
  @SwaggerResponse(400, { dataExample: createMessageObject(KFTC_API_ERROR_MESSAGES["12"]) })
  @SwaggerResponse(400, { dataExample: createMessageObject(KFTC_API_ERROR_MESSAGES["20"]) })
  @SwaggerResponse(400, { dataExample: createMessageObject(KFTC_API_ERROR_MESSAGES["21"]) })
  @SwaggerResponse(400, { dataExample: createMessageObject(KFTC_API_ERROR_MESSAGES["22"]) })
  @SwaggerResponse(400, { dataExample: createMessageObject(KFTC_API_ERROR_MESSAGES["30"]) })
  @SwaggerResponse(400, { dataExample: createMessageObject(KFTC_API_ERROR_MESSAGES["31"]) })
  @SwaggerResponse(400, { dataExample: createMessageObject(KFTC_API_ERROR_MESSAGES["32"]) })
  @SwaggerResponse(400, { dataExample: createMessageObject(KFTC_API_ERROR_MESSAGES["33"]) })
  @SwaggerResponse(400, {
    dataExample: createMessageObject(KFTC_API_ERROR_MESSAGES.OPERATION_STATUS_NOT_NORMAL),
  })
  @SwaggerResponse(400, {
    dataExample: createMessageObject(
      KFTC_API_ERROR_MESSAGES.ONLINE_TRADING_COMPANY_DETAIL_NOT_FOUND,
    ),
  })
  @SwaggerResponse(400, { dataExample: createMessageObject(KFTC_API_ERROR_MESSAGES.HTTP_ERROR) })
  @SwaggerResponse(400, {
    dataExample: createMessageObject(KFTC_API_ERROR_MESSAGES.INTERNAL_ERROR),
  })
  // 스토어 생성 오류 응답
  @SwaggerResponse(400, {
    dataExample: createMessageObject(STORE_ERROR_MESSAGES.BUSINESS_REGISTRATION_NUMBER_MISMATCH),
  })
  @SwaggerResponse(400, {
    dataExample: createMessageObject(
      STORE_ERROR_MESSAGES.STORE_ALREADY_EXISTS_WITH_SAME_BUSINESS_INFO,
    ),
  })
  @SwaggerAuthResponses()
  async createStore(
    @Request() req: { user: JwtVerifiedPayload },
    @Body() createStoreDto: CreateStoreRequestDto,
  ) {
    return await this.storeService.createStoreForSeller(req.user.sub, createStoreDto);
  }

  /**
   * 예시 스토어 열기 API (2026-12-17)
   * 가입한 사장님이 스토어를 만들기 전에 기능을 먼저 둘러보는 예시 스토어를 연다. 사장님마다 하나라 이미 있으면 그 스토어를 준다.
   */
  @Post("/demo")
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({
    summary: "(로그인 필요) 예시 스토어 열기",
    description:
      "예시 상품·상태별 예시 주문·예시 채팅이 있는 예시 스토어를 연다(없으면 만든다). 손님 목록·예약·운영 숫자·휴대폰 알림에서는 빠지고, 실제 스토어를 만들면 지워진다(사장님이 올린 상품·직접 적은 주문·피드는 새 스토어로 옮김). 실제 스토어가 있으면 400.",
  })
  @SwaggerResponse(200, { dataDto: CreateStoreResponseDto })
  @SwaggerResponse(400, {
    dataExample: createMessageObject(STORE_ERROR_MESSAGES.DEMO_STORE_NOT_NEEDED),
  })
  @SwaggerAuthResponses()
  async openDemoStore(@Request() req: { user: JwtVerifiedPayload }) {
    return await this.storeDemoService.openForSeller(req.user.sub);
  }

  /**
   * 내 스토어 목록 조회 API
   * 현재 로그인한 사용자가 등록한 모든 스토어 목록을 조회합니다. 검색, 정렬, 페이지네이션을 지원합니다.
   */
  @AllowActAs()
  @Get("/list")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "(로그인 필요) 내 스토어 목록 조회",
    description:
      "현재 로그인한 사용자가 등록한 모든 스토어 목록을 조회합니다. 검색어(스토어명), 정렬, 상품 필터(sizes, minPrice, maxPrice, productCategoryTypes), 페이지네이션을 지원합니다.",
  })
  @SwaggerResponse(200, { dataDto: StoreListResponseDto })
  @SwaggerAuthResponses()
  async getMyStores(
    @Request() req: { user: JwtVerifiedPayload },
    @Query() query: GetSellerStoresRequestDto,
  ) {
    // 운영자 대신 입력 중(기획 I-41)이면 들어간 가게만 보인다
    return await this.storeService.getStoresByUserIdForSeller(
      req.user.sub,
      query,
      req.user.actor?.storeId,
    );
  }

  /**
   * 내 스토어 상세 조회 API
   * 자신이 소유한 스토어만 조회 가능합니다.
   * 로그인한 사용자의 경우 해당 스토어의 좋아요 여부(isLiked)도 함께 반환됩니다.
   */
  @AllowActAs()
  @Get(":id")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "(로그인 필요) 스토어 상세 조회",
    description:
      "자신이 소유한 스토어의 상세 정보를 조회합니다. 로그인한 사용자의 경우 해당 스토어의 좋아요 여부(isLiked)도 함께 반환됩니다.",
  })
  @SwaggerResponse(200, { dataDto: StoreResponseDto })
  @SwaggerAuthResponses()
  @SwaggerResponse(403, { dataExample: createMessageObject(STORE_ERROR_MESSAGES.FORBIDDEN) })
  @SwaggerResponse(404, { dataExample: createMessageObject(STORE_ERROR_MESSAGES.NOT_FOUND) })
  async getStoreDetail(@Param("id") id: string, @Request() req: { user: JwtVerifiedPayload }) {
    return await this.storeService.getStoreByIdForSeller(id, req.user);
  }

  /**
   * 링크 효과 API (기획 I-45)
   * 판매자 앱 "손님에게 링크 보내기" 창에 최근 30일 링크로 온 손님 수와 예약 신청 수를 보인다.
   */
  @Get(":id/link-stats")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "(로그인 필요) 링크 효과 조회",
    description:
      "최근 30일 동안 사장님이 보낸 가게·상품 링크(?from=link)로 들어온 손님 기기 수와, 그 링크로 들어와 한 예약 신청 수(취소 포함)를 돌려줍니다. 자신이 소유한 스토어만 조회할 수 있습니다.",
  })
  @SwaggerResponse(200, { dataDto: StoreLinkStatsResponseDto })
  @SwaggerAuthResponses()
  @SwaggerResponse(403, { dataExample: createMessageObject(STORE_ERROR_MESSAGES.FORBIDDEN) })
  @SwaggerResponse(404, { dataExample: createMessageObject(STORE_ERROR_MESSAGES.NOT_FOUND) })
  async getLinkStats(@Param("id") id: string, @Request() req: { user: JwtVerifiedPayload }) {
    return await this.storeLinkStatsService.getStatsForSeller(id, req.user);
  }

  /**
   * 스토어 영업 캘린더 수정 API
   * 정기 휴무·표준 영업 시간·날짜별 예외를 저장합니다.
   */
  @AllowActAs()
  @Put(":id/business-calendar")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "(로그인 필요) 스토어 영업 캘린더 수정",
    description:
      "정기 휴무 요일(0=일…6=토), 표준 영업 시간(HH:mm, 30분 단위), 날짜별 예외를 저장합니다. 픽업 시각은 Asia/Seoul 기준. 표준(또는 일별 영업)이 00:00~00:00이면 하루 전체(모든 시각)로 해석하고, 그 외에는 종료 시각은 픽업 구간 상한(미포함)입니다.",
  })
  @SwaggerResponse(200, { dataDto: UpdateStoreBusinessCalendarResponseDto })
  @SwaggerAuthResponses()
  @SwaggerResponse(400, {
    dataExample: createMessageObject(STORE_ERROR_MESSAGES.BUSINESS_CALENDAR_ORDER_CONFLICT),
  })
  @SwaggerResponse(400, {
    dataExample: createMessageObject(STORE_ERROR_MESSAGES.BUSINESS_CALENDAR_STANDARD_TIME_ORDER),
  })
  @SwaggerResponse(403, { dataExample: createMessageObject(STORE_ERROR_MESSAGES.FORBIDDEN) })
  @SwaggerResponse(404, { dataExample: createMessageObject(STORE_ERROR_MESSAGES.NOT_FOUND) })
  async updateBusinessCalendar(
    @Param("id") id: string,
    @Body() body: StoreBusinessCalendarDto,
    @Request() req: { user: JwtVerifiedPayload },
  ) {
    return await this.storeService.updateBusinessCalendarForSeller(id, body, req.user);
  }

  /**
   * 모든 상품에 같은 안내 저장 API
   * 픽업·보관·상담 방법처럼 상품마다 되풀이하던 글을 스토어에 한 번만 적습니다.
   */
  @AllowActAs()
  @Put(":id/product-guide")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "(로그인 필요) 모든 상품에 같은 안내 저장",
    description:
      "손님의 모든 상품 상세에서 상품 설명 아래에 똑같이 보이는 안내를 저장합니다. 빈 글자를 보내면 안내를 지웁니다.",
  })
  @SwaggerResponse(200, { dataDto: UpdateStoreProductGuideResponseDto })
  @SwaggerAuthResponses()
  @SwaggerResponse(403, { dataExample: createMessageObject(STORE_ERROR_MESSAGES.FORBIDDEN) })
  @SwaggerResponse(404, { dataExample: createMessageObject(STORE_ERROR_MESSAGES.NOT_FOUND) })
  async updateProductGuide(
    @Param("id") id: string,
    @Body() body: UpdateStoreProductGuideRequestDto,
    @Request() req: { user: JwtVerifiedPayload },
  ) {
    return await this.storeService.updateProductGuideForSeller(id, body, req.user);
  }

  /**
   * 스토어 수정 API
   * 판매자가 등록한 스토어를 수정합니다.
   */
  @AllowActAs()
  @Put(":id")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "(로그인 필요) 스토어 수정",
    description: "판매자가 등록한 스토어를 수정합니다.",
  })
  @SwaggerResponse(200, { dataDto: UpdateStoreResponseDto })
  @SwaggerAuthResponses()
  @SwaggerResponse(403, { dataExample: createMessageObject(STORE_ERROR_MESSAGES.FORBIDDEN) })
  @SwaggerResponse(404, { dataExample: createMessageObject(STORE_ERROR_MESSAGES.NOT_FOUND) })
  async updateStore(
    @Param("id") id: string,
    @Body() updateStoreDto: UpdateStoreRequestDto,
    @Request() req: { user: JwtVerifiedPayload },
  ) {
    return await this.storeService.updateStoreForSeller(id, updateStoreDto, req.user);
  }

  /**
   * 네이버 플레이스 연결 API
   * 매장 정보 가져오기·갱신에 쓸 네이버 매장을 정해 둡니다. 스토어 정보는 바꾸지 않습니다.
   */
  @AllowActAs()
  @Put(":id/naver-place")
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @ApiOperation({
    summary: "(로그인 필요) 스토어에 네이버 플레이스 연결",
    description:
      "미리보기에서 받은 플레이스 ID를 스토어에 연결합니다. 네이버에서 매장을 다시 확인한 뒤 저장하고, 확인한 매장 정보를 돌려줍니다. \n이미 연결돼 있으면 새 플레이스로 바꿉니다. 스토어 정보(이름·주소 등)는 바꾸지 않습니다. \n연결은 매장 소유 인증이 아닙니다.",
  })
  @SwaggerResponse(200, { dataDto: NaverPlacePreviewResponseDto })
  @SwaggerAuthResponses()
  @SwaggerResponse(403, { dataExample: createMessageObject(STORE_ERROR_MESSAGES.FORBIDDEN) })
  @SwaggerResponse(404, { dataExample: createMessageObject(NAVER_PLACE_ERROR_MESSAGES.NOT_FOUND) })
  @SwaggerResponse(502, {
    dataExample: createMessageObject(NAVER_PLACE_ERROR_MESSAGES.FETCH_FAILED),
  })
  async connectNaverPlace(
    @Param("id") id: string,
    @Body() body: ConnectNaverPlaceRequestDto,
    @Request() req: { user: JwtVerifiedPayload },
  ) {
    return await this.storeNaverPlaceService.connectForSeller(id, body.placeId, req.user);
  }

  /**
   * 네이버 플레이스 연결 해제 API
   */
  @AllowActAs()
  @Delete(":id/naver-place")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "(로그인 필요) 스토어의 네이버 플레이스 연결 해제",
    description: "네이버 플레이스 연결을 끊습니다. 이미 가져와 저장한 스토어 정보는 그대로 둡니다.",
  })
  @SwaggerResponse(200, { dataDto: UpdateStoreResponseDto })
  @SwaggerAuthResponses()
  @SwaggerResponse(403, { dataExample: createMessageObject(STORE_ERROR_MESSAGES.FORBIDDEN) })
  @SwaggerResponse(404, { dataExample: createMessageObject(STORE_ERROR_MESSAGES.NOT_FOUND) })
  async disconnectNaverPlace(
    @Param("id") id: string,
    @Request() req: { user: JwtVerifiedPayload },
  ) {
    return await this.storeNaverPlaceService.disconnectForSeller(id, req.user);
  }
}
