import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import * as bcrypt from "bcrypt";
import * as speakeasy from "speakeasy";
import { PrismaService } from "@apps/backend/infra/database/prisma.service";
import { JwtUtil } from "@apps/backend/modules/auth/utils/jwt.util";
import { AdminConfigService } from "@apps/backend/modules/admin-management/services/admin-config.service";
import {
  ADMIN_BCRYPT_SALT_ROUNDS,
  ADMIN_TOTP_ISSUER,
  AUDIENCE,
  AUTH_ERROR_MESSAGES,
  AUTH_SUCCESS_MESSAGES,
  TOKEN_TYPES,
} from "@apps/backend/modules/auth/constants/auth.constants";
import {
  AdminLoginRequestDto,
  AdminRegisterRequestDto,
  AdminRegisterResponseDto,
  AdminTotpEnableRequestDto,
  AdminTotpVerifyLoginRequestDto,
} from "@apps/backend/modules/auth/dto/auth-admin.dto";
import { JwtVerifiedPayload } from "@apps/backend/modules/auth/types/auth.types";
import { ActAsOtpGuard } from "@apps/backend/modules/act-as/utils/act-as-otp-guard.util";
import { OpsAlertService } from "@apps/backend/modules/ops-alert/ops-alert.service";
import {
  type AdminAccessRequest,
  AdminAccessLogService,
} from "@apps/backend/modules/admin-access-log/services/admin-access-log.service";

/**
 * 없는 아이디도 비밀번호 비교를 한 번 해서, 응답 시간으로 있는 아이디를 가려내지 못하게 한다(12-22 검토).
 * 아무 데도 쓰지 않는 무작위 글자의 해시다(ADMIN_BCRYPT_SALT_ROUNDS와 같은 비용 12).
 */
const TIMING_DUMMY_PASSWORD_HASH = "$2b$12$/DQ1rCVOUA2hIgO9V6l0POzQpRF0OIzswXGJBhZOF2v31ziQlZcRi";

/**
 * 관리자 인증 서비스 (회원가입·로그인·TOTP)
 */
@Injectable()
export class AuthAdminService {
  /**
   * 로그인 2단계 OTP 지키기(12-22 검토) — 가게 대신 입력 OTP와 같은 규칙: 관리자마다 15분 안에 5번 틀리면 15분 막고
   * (막힐 때 운영 알림 한 번), 한 번 쓴 코드는 90초 동안 다시 받지 않는다. 전에는 접속 주소마다 분당 10번만 막아
   * 비밀번호를 아는 사람이 주소를 바꿔 가며 코드를 맞힐 수 있었다.
   */
  private readonly loginOtpGuard = new ActAsOtpGuard();

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtUtil: JwtUtil,
    private readonly adminConfigService: AdminConfigService,
    private readonly opsAlert: OpsAlertService,
    private readonly accessLog: AdminAccessLogService,
  ) {}

  /**
   * 관리자 회원가입
   */
  async register(
    dto: AdminRegisterRequestDto,
    req: AdminAccessRequest,
  ): Promise<AdminRegisterResponseDto> {
    const exists = await this.prisma.admin.findUnique({ where: { username: dto.username } });
    if (exists) {
      throw new ConflictException(AUTH_ERROR_MESSAGES.USERNAME_ALREADY_EXISTS);
    }

    const requireApproval = await this.adminConfigService.getRequireApproval();
    const approvalStatus = requireApproval ? ("PENDING" as const) : ("APPROVED" as const);
    const approvedAt = requireApproval ? null : new Date();

    const passwordHash = await bcrypt.hash(dto.password, ADMIN_BCRYPT_SALT_ROUNDS);
    const admin = await this.prisma.admin.create({
      data: { username: dto.username, passwordHash, approvalStatus, approvedAt },
      select: { id: true, username: true, approvalStatus: true, createdAt: true },
    });
    // 탈퇴하면 계정 줄이 지워져, 언제 권한을 받았는지는 이 기록에만 남는다
    await this.accessLog.record(admin, req, 201);

    return {
      id: admin.id,
      username: admin.username,
      approvalStatus: admin.approvalStatus,
      requiresApproval: requireApproval,
      createdAt: admin.createdAt,
    };
  }

  /**
   * 관리자 로그인 1단계 (비밀번호 검증 후 TOTP 설정/검증 대기 토큰 발급)
   */
  async login(dto: AdminLoginRequestDto) {
    const admin = await this.prisma.admin.findUnique({ where: { username: dto.username } });
    // 없는 아이디·꺼진 계정도 비교를 한 번 한다(응답 시간이 같게)
    const passwordMatch = await bcrypt.compare(
      dto.password,
      admin?.passwordHash ?? TIMING_DUMMY_PASSWORD_HASH,
    );
    if (!admin || !admin.isActive || !passwordMatch) {
      throw new UnauthorizedException(AUTH_ERROR_MESSAGES.ADMIN_LOGIN_INVALID_CREDENTIALS);
    }

    if (admin.approvalStatus === "PENDING") {
      throw new ForbiddenException(AUTH_ERROR_MESSAGES.ADMIN_REGISTRATION_PENDING);
    }
    if (admin.approvalStatus === "REJECTED") {
      throw new ForbiddenException(AUTH_ERROR_MESSAGES.ADMIN_REGISTRATION_REJECTED);
    }

    await this.prisma.admin.update({
      where: { id: admin.id },
      data: { lastLoginAt: new Date() },
    });

    if (!admin.isTotpEnabled) {
      const totpSetupPendingToken = await this.jwtUtil.generateTotpSetupPendingToken({
        sub: admin.id,
        aud: AUDIENCE.ADMIN,
      });
      return { requireTotpSetup: true as const, totpSetupPendingToken };
    }

    const totpPendingToken = await this.jwtUtil.generateTotpPendingToken({
      sub: admin.id,
      aud: AUDIENCE.ADMIN,
    });

    return { requireTotp: true, totpPendingToken };
  }

  /**
   * 관리자 로그인 2단계 (TOTP 검증 후 액세스·리프레시 토큰 발급)
   */
  async verifyTotpLogin(dto: AdminTotpVerifyLoginRequestDto, req: AdminAccessRequest) {
    let payload: { sub: string; type?: string; aud: string };
    try {
      payload = await this.jwtUtil.verifyToken(dto.totpPendingToken);
    } catch {
      throw new UnauthorizedException(AUTH_ERROR_MESSAGES.ADMIN_TOTP_PENDING_TOKEN_INVALID);
    }

    if (payload.type !== TOKEN_TYPES.TOTP_PENDING || payload.aud !== AUDIENCE.ADMIN) {
      throw new UnauthorizedException(AUTH_ERROR_MESSAGES.ADMIN_TOTP_PENDING_TOKEN_INVALID);
    }

    const admin = await this.prisma.admin.findUnique({
      where: { id: payload.sub },
      select: {
        id: true,
        username: true,
        isActive: true,
        approvalStatus: true,
        isTotpEnabled: true,
        totpSecret: true,
      },
    });

    if (!admin || !admin.isActive || !admin.isTotpEnabled || !admin.totpSecret) {
      throw new UnauthorizedException(AUTH_ERROR_MESSAGES.ADMIN_ACCOUNT_INVALID_STATE);
    }

    if (admin.approvalStatus !== "APPROVED") {
      throw new ForbiddenException(AUTH_ERROR_MESSAGES.ADMIN_NOT_APPROVED);
    }

    // 막힌 동안은 맞는 코드도 받지 않는다
    this.loginOtpGuard.assertNotLocked(admin.id);
    const isValid = speakeasy.totp.verify({
      secret: admin.totpSecret,
      encoding: "base32",
      token: dto.totpCode,
      window: 1,
    });

    if (!isValid) {
      const locked = this.loginOtpGuard.recordFailure(admin.id);
      if (locked) {
        void this.opsAlert.notifyAdminLoginOtpLocked({
          adminUsername: admin.username,
          failures: locked.failures,
          lockedUntil: locked.until,
        });
      }
      throw new BadRequestException(AUTH_ERROR_MESSAGES.OTP_CODE_INVALID);
    }
    // 같은 코드로 두 번 들어가지 않게(코드는 앞뒤 30초까지 맞아 90초쯤 다시 쓸 수 있었음)
    this.loginOtpGuard.consume(admin.id, dto.totpCode);

    const tokens = await this.jwtUtil.generateTokenPair({ sub: admin.id, aud: AUDIENCE.ADMIN });
    // 로그인 전 요청이라 전역 인터셉터는 누구인지 모른다
    await this.accessLog.record(admin, req, 200);
    return tokens;
  }

  /**
   * Google OTP 설정 시작 (secret·otpauth URL 발급)
   */
  async setupTotp(adminId: string) {
    const admin = await this.prisma.admin.findUnique({ where: { id: adminId } });
    if (!admin) {
      throw new UnauthorizedException(AUTH_ERROR_MESSAGES.ADMIN_ACCOUNT_NOT_FOUND);
    }

    const secretObj = speakeasy.generateSecret({
      name: `${ADMIN_TOTP_ISSUER}:${admin.username}`,
      issuer: ADMIN_TOTP_ISSUER,
    });

    await this.prisma.admin.update({
      where: { id: adminId },
      data: { totpSecret: secretObj.base32, isTotpEnabled: false },
    });

    return {
      secret: secretObj.base32,
      otpauthUrl: secretObj.otpauth_url ?? "",
    };
  }

  /**
   * Google OTP 활성화
   */
  async enableTotp(adminId: string, dto: AdminTotpEnableRequestDto) {
    const admin = await this.prisma.admin.findUnique({
      where: { id: adminId },
      select: { totpSecret: true },
    });

    if (!admin?.totpSecret) {
      throw new BadRequestException(AUTH_ERROR_MESSAGES.TOTP_SETUP_REQUIRED);
    }

    const isValid = speakeasy.totp.verify({
      secret: admin.totpSecret,
      encoding: "base32",
      token: dto.totpCode,
      window: 1,
    });

    if (!isValid) {
      throw new BadRequestException(AUTH_ERROR_MESSAGES.OTP_CODE_INVALID);
    }

    await this.prisma.admin.update({
      where: { id: adminId },
      data: { isTotpEnabled: true },
    });

    return { message: AUTH_SUCCESS_MESSAGES.ADMIN_TOTP_ENABLED };
  }

  /**
   * 액세스 토큰 유효 확인 (`GET /auth/me`)
   */
  getSessionAvailability(user: JwtVerifiedPayload): { available: true } {
    void user.sub;
    return { available: true as const };
  }
}
