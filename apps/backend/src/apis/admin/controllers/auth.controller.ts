import { Controller, Post, Get, Body, HttpCode, HttpStatus, Request } from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import { ApiTags, ApiOperation, ApiExtraModels } from "@nestjs/swagger";
import { AuthService } from "@apps/backend/modules/auth/auth.service";
import { Auth } from "@apps/backend/modules/auth/decorators/auth.decorator";
import { SwaggerResponse } from "@apps/backend/common/decorators/swagger-response.decorator";
import { SwaggerAuthResponses } from "@apps/backend/common/decorators/swagger-auth-responses.decorator";
import { JwtVerifiedPayload } from "@apps/backend/modules/auth/types/auth.types";
import {
  AUDIENCE,
  AUTH_ERROR_MESSAGES,
  AUTH_SUCCESS_MESSAGES,
  SWAGGER_EXAMPLES,
  TOKEN_TYPES,
} from "@apps/backend/modules/auth/constants/auth.constants";
import {
  AdminLoginRequestDto,
  AdminRegisterRequestDto,
  AdminRegisterResponseDto,
  AdminTotpEnableRequestDto,
  AdminTotpVerifyLoginRequestDto,
} from "@apps/backend/modules/auth/dto/auth-admin.dto";

@ApiTags("[관리자] 인증")
@ApiExtraModels(AdminRegisterResponseDto)
@Controller(`${AUDIENCE.ADMIN}/auth`)
@Auth({ isPublic: true })
export class AdminAuthController {
  constructor(private readonly authService: AuthService) {}

  // 공개 API라 한 곳에서 계정을 많이 만들지 못하게(시간당 5번). 승인 설정이 꺼져 있으면 가입 즉시 관리자라 더 조인다
  @Post("register")
  @Throttle({ default: { limit: 5, ttl: 3600000 } })
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: "관리자 회원가입 (ID/비밀번호)" })
  @SwaggerResponse(201, { dataDto: AdminRegisterResponseDto })
  @SwaggerResponse(409, {
    dataExample: { message: AUTH_ERROR_MESSAGES.USERNAME_ALREADY_EXISTS },
  })
  async register(@Body() dto: AdminRegisterRequestDto) {
    return await this.authService.adminRegister(dto);
  }

  // 비밀번호·인증 앱 6자리를 마구 넣어 보지 못하게(분당 10번, 전체 기본은 100번)
  @Post("login")
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "관리자 로그인",
    description:
      "Google OTP 미등록: `requireTotpSetup`·`totpSetupPendingToken` 만 반환 → Bearer로 `POST .../totp/setup`·`totp/enable` 후 다시 로그인. " +
      "OTP 등록 완료 계정: `requireTotp`·`totpPendingToken` → `POST .../login/totp-verify` 후 액세스·리프레시 토큰.",
  })
  @SwaggerResponse(200, {
    dataExample: SWAGGER_EXAMPLES.ADMIN_LOGIN_TOTP_SETUP_REQUIRED,
  })
  @SwaggerResponse(
    200,
    { dataExample: SWAGGER_EXAMPLES.ADMIN_LOGIN_TOTP_PENDING },
    "이미 Google OTP를 켠 계정(비밀번호 검증 후 2단계 대기)",
  )
  async login(@Body() dto: AdminLoginRequestDto) {
    return await this.authService.adminLogin(dto);
  }

  @Post("login/totp-verify")
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "로그인 2단계: TOTP 코드 검증 후 최종 토큰 발급" })
  @SwaggerResponse(200, { dataExample: SWAGGER_EXAMPLES.TOKEN_RESPONSE })
  async verifyTotpLogin(@Body() dto: AdminTotpVerifyLoginRequestDto) {
    return await this.authService.adminVerifyTotpLogin(dto);
  }

  @Post("totp/setup")
  @HttpCode(HttpStatus.OK)
  @Auth({
    isPublic: false,
    audiences: [AUDIENCE.ADMIN],
    // 처음 OTP를 등록하는 임시 토큰으로만. 로그인 토큰으로도 되면 토큰이 샜을 때 OTP를 남의 앱으로 바꿔
    // 진짜 관리자를 막을 수 있었다(관리자 웹은 임시 토큰만 씀, 11-17 보안 점검 → 12-22 고침)
    jwtTypes: [TOKEN_TYPES.TOTP_SETUP_PENDING],
  })
  @ApiOperation({
    summary: "Google OTP 설정 시작",
    description:
      "`totp_setup_pending` 임시 토큰(로그인 1단계에서 OTP 미등록일 때 받음)으로만 호출.",
  })
  @SwaggerResponse(200, {
    dataExample: { secret: "JBSWY3DPEHPK3PXP", otpauthUrl: "otpauth://totp/..." },
  })
  @SwaggerAuthResponses()
  async setupTotp(@Request() req: { user: JwtVerifiedPayload }) {
    return await this.authService.adminSetupTotp(req.user.sub);
  }

  @Post("totp/enable")
  @HttpCode(HttpStatus.OK)
  @Auth({
    isPublic: false,
    audiences: [AUDIENCE.ADMIN],
    jwtTypes: [TOKEN_TYPES.TOTP_SETUP_PENDING],
  })
  @ApiOperation({
    summary: "Google OTP 활성화",
    description:
      "`totp_setup_pending` 임시 토큰으로만 호출. 앱에서 받은 6자리 코드로 검증 후 `isTotpEnabled` 가 true 가 됨.",
  })
  @SwaggerResponse(200, {
    dataExample: { message: AUTH_SUCCESS_MESSAGES.ADMIN_TOTP_ENABLED },
  })
  @SwaggerAuthResponses()
  async enableTotp(
    @Request() req: { user: JwtVerifiedPayload },
    @Body() dto: AdminTotpEnableRequestDto,
  ) {
    return await this.authService.adminEnableTotp(req.user.sub, dto);
  }

  @Get("me")
  @HttpCode(HttpStatus.OK)
  @Auth({ isPublic: false, audiences: [AUDIENCE.ADMIN] })
  @ApiOperation({ summary: "(로그인 필요) 액세스 토큰 유효 확인" })
  @SwaggerResponse(200, { dataExample: { available: true } })
  @SwaggerAuthResponses()
  async getMe(@Request() req: { user: JwtVerifiedPayload }) {
    return this.authService.getCurrentAdmin(req.user);
  }
}
