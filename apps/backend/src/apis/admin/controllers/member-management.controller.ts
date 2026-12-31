import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common";
import { ApiTags, ApiOperation, ApiExtraModels } from "@nestjs/swagger";
import { Auth } from "@apps/backend/modules/auth/decorators/auth.decorator";
import { HumanAdminGuard } from "@apps/backend/modules/auth/guards/human-admin.guard";
import { SwaggerResponse } from "@apps/backend/common/decorators/swagger-response.decorator";
import { SwaggerAuthResponses } from "@apps/backend/common/decorators/swagger-auth-responses.decorator";
import { PaginationMetaResponseDto } from "@apps/backend/common/dto/pagination-response.dto";
import { createMessageObject } from "@apps/backend/common/utils/message.util";
import {
  AUDIENCE,
  AUTH_ERROR_MESSAGES,
  AUTH_SUCCESS_MESSAGES,
} from "@apps/backend/modules/auth/constants/auth.constants";
import { LoginSessionService } from "@apps/backend/modules/login-session/services/login-session.service";
import { MEMBER_MANAGEMENT_ERROR_MESSAGES } from "@apps/backend/modules/member-management/constants/member-management.constants";
import { UpdateMemberActiveDto } from "@apps/backend/modules/member-management/dto/member-management-common.dto";
import {
  MemberConsumerItemResponseDto,
  MemberConsumerListQueryDto,
  MemberConsumerListResponseDto,
} from "@apps/backend/modules/member-management/dto/member-management-consumer.dto";
import {
  MemberSellerActiveResponseDto,
  MemberSellerItemResponseDto,
  MemberSellerListQueryDto,
  MemberSellerListResponseDto,
} from "@apps/backend/modules/member-management/dto/member-management-seller.dto";
import { MemberManagementService } from "@apps/backend/modules/member-management/services/member-management.service";
import { SellerOpenOrdersResponseDto } from "@apps/backend/modules/order/dto/order-admin-action.dto";

/**
 * 회원(구매자·판매자) 관리 컨트롤러
 */
@ApiTags("[관리자] 회원 관리")
@ApiExtraModels(
  MemberConsumerItemResponseDto,
  MemberConsumerListResponseDto,
  MemberSellerActiveResponseDto,
  MemberSellerItemResponseDto,
  MemberSellerListResponseDto,
  PaginationMetaResponseDto,
  SellerOpenOrdersResponseDto,
  UpdateMemberActiveDto,
)
@Controller(`${AUDIENCE.ADMIN}/member-management`)
@Auth({ isPublic: false, audiences: [AUDIENCE.ADMIN] })
export class AdminMemberManagementController {
  constructor(
    private readonly memberManagementService: MemberManagementService,
    private readonly loginSessionService: LoginSessionService,
  ) {}

  @Get("consumers")
  @UseGuards(HumanAdminGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "(로그인 필요) 구매자 목록 조회",
    description:
      "검색어(이름·닉네임·휴대폰 부분 일치)와 상태(ACTIVE/INACTIVE/WITHDRAWN) 필터로 구매자를 조회합니다. 최신 가입순, 누적 주문 수 포함.",
  })
  @SwaggerResponse(200, { dataDto: MemberConsumerListResponseDto })
  @SwaggerAuthResponses()
  async listConsumers(@Query() query: MemberConsumerListQueryDto) {
    return await this.memberManagementService.listConsumers(query);
  }

  @Patch("consumers/:id/active")
  @UseGuards(HumanAdminGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "(로그인 필요) 구매자 계정 활성/비활성 변경",
    description:
      "isActive: false면 로그인·인증 API 이용이 차단됩니다. 계정·연관 데이터는 유지되며, 다시 활성하면 기존과 동일하게 이용할 수 있습니다. 탈퇴한 회원은 변경할 수 없습니다.",
  })
  @SwaggerResponse(200, { dataDto: MemberConsumerItemResponseDto })
  @SwaggerAuthResponses()
  @SwaggerResponse(400, {
    dataExample: createMessageObject(MEMBER_MANAGEMENT_ERROR_MESSAGES.MEMBER_WITHDRAWN),
  })
  @SwaggerResponse(404, {
    dataExample: createMessageObject(MEMBER_MANAGEMENT_ERROR_MESSAGES.CONSUMER_NOT_FOUND),
  })
  async updateConsumerActive(@Param("id") id: string, @Body() dto: UpdateMemberActiveDto) {
    return await this.memberManagementService.updateConsumerActive(id, dto);
  }

  @Post("consumers/:id/end-logins")
  @UseGuards(HumanAdminGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "(로그인 필요) 구매자의 모든 기기 로그인 끊기",
    description:
      "휴대폰을 잃어버린 손님처럼 들어와 있는 로그인을 모두 끊습니다. 계정은 그대로라 다시 로그인하면 쓸 수 있습니다.",
  })
  @SwaggerResponse(200, { dataExample: createMessageObject(AUTH_SUCCESS_MESSAGES.LOGINS_ENDED) })
  @SwaggerAuthResponses()
  @SwaggerResponse(404, {
    dataExample: createMessageObject(AUTH_ERROR_MESSAGES.LOGIN_END_ACCOUNT_NOT_FOUND),
  })
  async endConsumerLogins(@Param("id") id: string) {
    await this.loginSessionService.endAll(AUDIENCE.CONSUMER, id);
    return createMessageObject(AUTH_SUCCESS_MESSAGES.LOGINS_ENDED);
  }

  @Get("sellers")
  @UseGuards(HumanAdminGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "(로그인 필요) 판매자 목록 조회",
    description:
      "검색어(이름·닉네임·휴대폰 부분 일치), 상태(ACTIVE/INACTIVE/WITHDRAWN), 검증 상태(SellerVerificationStatus), " +
      "세그먼트 키(segmentKey) 필터로 판매자를 조회합니다. 최신 가입순, 보유 스토어·소속 세그먼트 포함.",
  })
  @SwaggerResponse(200, { dataDto: MemberSellerListResponseDto })
  @SwaggerAuthResponses()
  async listSellers(@Query() query: MemberSellerListQueryDto) {
    return await this.memberManagementService.listSellers(query);
  }

  @Get("sellers/:id/open-orders")
  @UseGuards(HumanAdminGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "(로그인 필요) 판매자의 진행 중 예약 수",
    description:
      "정지하기 전에 보여 줄 수입니다. 입금 전 예약은 정지하면 취소되고, 입금한 예약은 그대로 남습니다. 심사용·예시 스토어의 예시 주문은 세지 않습니다.",
  })
  @SwaggerResponse(200, { dataDto: SellerOpenOrdersResponseDto })
  @SwaggerAuthResponses()
  @SwaggerResponse(404, {
    dataExample: createMessageObject(MEMBER_MANAGEMENT_ERROR_MESSAGES.SELLER_NOT_FOUND),
  })
  async countSellerOpenOrders(@Param("id") id: string) {
    return await this.memberManagementService.countSellerOpenOrders(id);
  }

  @Patch("sellers/:id/active")
  @UseGuards(HumanAdminGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "(로그인 필요) 판매자 계정 활성/비활성 변경",
    description:
      "isActive: false면 로그인·인증 API 이용이 차단되고, 입금 전 예약이 취소되면서 손님에게 알림이 갑니다(다시 활성해도 돌아오지 않음). " +
      "계정·스토어·입금한 예약은 유지되며, 다시 활성하면 기존과 동일하게 이용할 수 있습니다. 탈퇴한 회원은 변경할 수 없습니다.",
  })
  @SwaggerResponse(200, { dataDto: MemberSellerActiveResponseDto })
  @SwaggerAuthResponses()
  @SwaggerResponse(400, {
    dataExample: createMessageObject(MEMBER_MANAGEMENT_ERROR_MESSAGES.MEMBER_WITHDRAWN),
  })
  @SwaggerResponse(404, {
    dataExample: createMessageObject(MEMBER_MANAGEMENT_ERROR_MESSAGES.SELLER_NOT_FOUND),
  })
  async updateSellerActive(@Param("id") id: string, @Body() dto: UpdateMemberActiveDto) {
    return await this.memberManagementService.updateSellerActive(id, dto);
  }

  @Post("sellers/:id/end-logins")
  @UseGuards(HumanAdminGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "(로그인 필요) 판매자의 모든 기기 로그인 끊기",
    description: "구매자와 같습니다. 진행 중인 가게 대신 입력은 끝나지 않습니다.",
  })
  @SwaggerResponse(200, { dataExample: createMessageObject(AUTH_SUCCESS_MESSAGES.LOGINS_ENDED) })
  @SwaggerAuthResponses()
  @SwaggerResponse(404, {
    dataExample: createMessageObject(AUTH_ERROR_MESSAGES.LOGIN_END_ACCOUNT_NOT_FOUND),
  })
  async endSellerLogins(@Param("id") id: string) {
    await this.loginSessionService.endAll(AUDIENCE.SELLER, id);
    return createMessageObject(AUTH_SUCCESS_MESSAGES.LOGINS_ENDED);
  }
}
