import { OpsAlertService } from "@apps/backend/modules/ops-alert/ops-alert.service";
import {
  Injectable,
  ConflictException,
  BadRequestException,
  ForbiddenException,
} from "@nestjs/common";
import { PrismaService } from "@apps/backend/infra/database/prisma.service";
import { JwtUtil } from "@apps/backend/modules/auth/utils/jwt.util";
import { ConfigService } from "@nestjs/config";
import axios, { AxiosInstance } from "axios";
import * as jwt from "jsonwebtoken";
import jwksClient from "jwks-rsa";
import {
  AUTH_ERROR_MESSAGES,
  AUDIENCE,
  AudienceConst,
  OAUTH_REDIRECT_PATHS,
  APPLE_PRIMARY_APP_ID,
  APPLE_ISSUER,
  getAppleRedirectBaseUrl,
  getSellerAppleRedirectUri,
  PhoneVerificationPurpose,
} from "@apps/backend/modules/auth/constants/auth.constants";
import { AppleUserInfo, AppleIdTokenPayload } from "@apps/backend/modules/auth/types/auth.types";
import { AuthPhoneService } from "@apps/backend/modules/auth/services/auth-phone.service";
import { PhoneUtil } from "@apps/backend/modules/auth/utils/phone.util";
import { phoneTakenConflict } from "@apps/backend/modules/auth/utils/phone-conflict.util";
import {
  AppleLoginRequestDto,
  AppleRegisterRequestDto,
  SellerAppleRegisterRequestDto,
} from "@apps/backend/modules/auth/dto/auth-apple-oauth.dto";
import { buildSellerAppleCallbackUrl } from "@apps/backend/modules/auth/utils/apple-signin.util";
import { buildInitialNickname } from "@apps/backend/modules/auth/utils/register-nickname.util";
import { ExternalApiErrorUtil } from "@apps/backend/common/utils/external-api-error.util";
import { TokenEncryptionUtil } from "@apps/backend/common/utils/token-encryption.util";
import { TermsService } from "@apps/backend/modules/terms/terms.service";
import { rethrowRegisterUniqueConflict } from "@apps/backend/modules/auth/utils/register-conflict.util";

/**
 * 애플(Sign in with Apple) OAuth — 구매자(web-user)와 판매자(web-seller, 2026-11-26 판매자 앱 심사 4.8).
 * 두 쪽이 Services ID 하나를 같이 써서 같은 애플 계정이면 `sub`(appleId)가 같다 — 탈퇴 때 다른 쪽 계정이 남아 있으면 revoke하지 않는다.
 * 판매자는 Return URL이 서버 주소(`getSellerAppleRedirectUri`)라 form_post를 서버가 받아 판매자 웹으로 code를 넘긴다.
 *
 * 구글/카카오와 다른 점 (반드시 숙지):
 * - `client_secret`이 고정 문자열이 아니라 매 요청 직전 서버가 직접 서명하는 JWT(ES256).
 * - Google처럼 access_token으로 별도 userinfo를 조회하지 않고, 토큰 교환 응답에 함께 오는
 *   `id_token`(JWT)을 Apple JWKS로 검증해 `sub`/`email`을 바로 추출.
 * - `refresh_token`은 탈퇴 시 `/auth/revoke` 호출(Apple 가이드라인 5.1.1(v))에 필요해 암호화 후 저장.
 * - Return URL 도메인은 `PUBLIC_USER_DOMAIN`(dev=localhost)이 아니라 `getAppleRedirectBaseUrl`
 *   (dev도 staging 도메인 고정 — Apple Services ID는 HTTPS 도메인만 등록 가능).
 */
@Injectable()
export class AuthAppleOauthService {
  private readonly teamId: string;
  private readonly keyId: string;
  private readonly privateKey: string;
  private readonly clientId: string;
  private readonly redirectUri: string;
  /** 판매자 Return URL(서버 주소) — 토큰 교환 redirect_uri도 이 값 */
  private readonly sellerRedirectUri: string;
  /** 판매자 웹 주소 — form_post를 받은 뒤 code를 넘길 곳 */
  private readonly sellerBase: string;
  private readonly httpClient: AxiosInstance;
  private readonly jwks: ReturnType<typeof jwksClient>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtUtil: JwtUtil,
    private readonly configService: ConfigService,
    private readonly authPhoneService: AuthPhoneService,
    private readonly termsService: TermsService,
    private readonly tokenEncryptionUtil: TokenEncryptionUtil,
    private readonly opsAlert: OpsAlertService,
  ) {
    this.teamId = configService.get<string>("APPLE_TEAM_ID")!;
    this.keyId = configService.get<string>("APPLE_KEY_ID")!;
    this.privateKey = configService.get<string>("APPLE_PRIVATE_KEY")!.replace(/\\n/g, "\n");
    this.clientId = configService.get<string>("APPLE_CLIENT_ID")!;
    this.redirectUri = `${getAppleRedirectBaseUrl(configService.get<string>("NODE_ENV"))}${OAUTH_REDIRECT_PATHS.APPLE}`;
    this.sellerRedirectUri = getSellerAppleRedirectUri(configService.get<string>("NODE_ENV"));
    this.sellerBase = configService.get<string>("PUBLIC_SELLER_DOMAIN")!;
    this.httpClient = axios.create({
      timeout: 30000,
      headers: {
        "User-Agent": "Picake-Backend/1.0",
        Accept: "application/json",
        "Accept-Encoding": "gzip, deflate, br",
      },
      maxRedirects: 5,
      /** 4xx도 throw 하지 않음 → 아래에서 status·본문 검증 필수 */
      validateStatus: (status) => status < 500,
      httpsAgent: new (require("https").Agent)({
        keepAlive: true,
        keepAliveMsecs: 30000,
        maxSockets: 50,
        maxFreeSockets: 10,
        timeout: 30000,
        freeSocketTimeout: 30000,
      }),
    });
    this.jwks = jwksClient({
      jwksUri: `${APPLE_ISSUER}/auth/keys`,
      cache: true,
      cacheMaxAge: 6 * 60 * 60 * 1000,
      rateLimit: true,
    });
  }

  async consumerAppleLoginWithCode(dto: AppleLoginRequestDto) {
    const appleUserInfo = await this.exchangeCodeForToken(dto.code, this.redirectUri);
    return this.appleLogin(appleUserInfo);
  }

  /** 판매자 — 판매자 웹이 서버 콜백에서 받은 code로 부른다(토큰 교환 redirect_uri는 서버 Return URL) */
  async sellerAppleLoginWithCode(dto: AppleLoginRequestDto) {
    const appleUserInfo = await this.exchangeCodeForToken(dto.code, this.sellerRedirectUri);
    return this.appleLoginSeller(appleUserInfo);
  }

  /** 판매자 Return URL로 온 애플 form_post 본문 → 판매자 웹 콜백 주소(303으로 보냄) */
  sellerAppleCallbackRedirectUrl(form: unknown): string {
    return buildSellerAppleCallbackUrl(this.sellerBase, form);
  }

  /**
   * 매 요청 직전 Team ID/Key ID/`.p8` private key로 서명하는 client_secret(ES256 JWT).
   * Apple 최대 만료 6개월까지 허용하지만 재사용할 이유가 없어 요청마다 새로 발급합니다(1시간).
   */
  private buildClientSecret(): string {
    const now = Math.floor(Date.now() / 1000);
    return jwt.sign(
      {
        iss: this.teamId,
        iat: now,
        exp: now + 3600,
        aud: APPLE_ISSUER,
        sub: this.clientId,
      },
      this.privateKey,
      { algorithm: "ES256", keyid: this.keyId },
    );
  }

  /**
   * Authorization Code로 토큰 교환 후 id_token 검증.
   * @throws BadRequestException `APPLE_OAUTH_TOKEN_EXCHANGE_FAILED` — 코드 만료·redirect_uri 불일치 등
   */
  private async exchangeCodeForToken(code: string, redirectUri: string): Promise<AppleUserInfo> {
    try {
      const tokenResponse = await this.httpClient.post(
        `${APPLE_ISSUER}/auth/token`,
        new URLSearchParams({
          client_id: this.clientId,
          client_secret: this.buildClientSecret(),
          code: decodeURIComponent(code),
          grant_type: "authorization_code",
          redirect_uri: redirectUri,
        }),
        { headers: { "Content-Type": "application/x-www-form-urlencoded" } },
      );

      const idToken = tokenResponse.data?.id_token;
      const refreshToken = tokenResponse.data?.refresh_token;
      if (!idToken || !refreshToken) {
        const failure = {
          provider: "apple",
          module: "auth-apple-oauth",
          operation: "token-exchange",
          ...ExternalApiErrorUtil.fromResponseBody(tokenResponse.data, tokenResponse.status),
          details: { redirectUri },
        };
        ExternalApiErrorUtil.reportFailure(
          failure,
          ExternalApiErrorUtil.createFailureError(failure, "no_id_token_or_refresh_token"),
        );
        throw new BadRequestException(AUTH_ERROR_MESSAGES.APPLE_OAUTH_TOKEN_EXCHANGE_FAILED);
      }

      const payload = await this.verifyIdToken(idToken);
      const appleId = payload.sub;
      const appleEmail = payload.email;
      if (!appleId || !appleEmail) {
        const failure = {
          provider: "apple",
          module: "auth-apple-oauth",
          operation: "id-token-verify",
          details: { hasAppleId: Boolean(appleId), hasAppleEmail: Boolean(appleEmail) },
        };
        ExternalApiErrorUtil.reportFailure(
          failure,
          ExternalApiErrorUtil.createFailureError(failure, "missing_sub_or_email"),
        );
        throw new BadRequestException(AUTH_ERROR_MESSAGES.APPLE_OAUTH_TOKEN_EXCHANGE_FAILED);
      }

      return {
        userInfo: { appleId, appleEmail },
        refreshToken,
      };
    } catch (error: any) {
      if (error instanceof BadRequestException) {
        throw error;
      }

      const failure = {
        provider: "apple",
        module: "auth-apple-oauth",
        operation: "exchange-code-for-token",
        ...ExternalApiErrorUtil.fromAxiosError(error),
        details: { redirectUri },
      };
      ExternalApiErrorUtil.reportFailure(failure, error);
      throw new BadRequestException(AUTH_ERROR_MESSAGES.APPLE_OAUTH_TOKEN_EXCHANGE_FAILED);
    }
  }

  /**
   * Apple JWKS(`https://appleid.apple.com/auth/keys`)로 id_token 서명 검증(RS256).
   * `aud`는 웹 리다이렉트(Services ID)·네이티브(Primary App ID) 값을 모두 허용합니다
   * (심사 통과를 위해 웹 방식을 우선 쓰되, 추후 네이티브 전환 시에도 코드 변경 없이 대응).
   */
  private verifyIdToken(idToken: string): Promise<AppleIdTokenPayload> {
    return new Promise((resolve, reject) => {
      jwt.verify(
        idToken,
        (header, callback) => {
          if (!header.kid) {
            callback(new Error("id_token header에 kid가 없습니다."));
            return;
          }
          this.jwks.getSigningKey(header.kid, (err, key) => {
            if (err || !key) {
              callback(err ?? new Error("Apple JWKS에서 signing key를 찾지 못했습니다."));
              return;
            }
            callback(null, key.getPublicKey());
          });
        },
        {
          algorithms: ["RS256"],
          audience: [this.clientId, APPLE_PRIMARY_APP_ID],
          issuer: APPLE_ISSUER,
        },
        (err, decoded) => {
          if (err || !decoded) {
            reject(err ?? new Error("id_token 검증에 실패했습니다."));
            return;
          }
          resolve(decoded as AppleIdTokenPayload);
        },
      );
    });
  }

  /** 가입표에 담을 갱신 토큰 암호문. 암호화에 실패해도 가입은 막지 않는다(그 계정은 다음 애플 로그인 때 저장) */
  private encryptRefreshTokenForTicket(refreshToken: string): string | undefined {
    try {
      return this.tokenEncryptionUtil.encrypt(refreshToken);
    } catch (error) {
      ExternalApiErrorUtil.reportFailure(
        { provider: "apple", module: "auth-apple-oauth", operation: "encrypt-refresh-token" },
        error,
      );
      return undefined;
    }
  }

  /**
   * 가입이 필요할 때(400 PHONE_VERIFICATION_REQUIRED) 화면에 줄 응답.
   * 서버가 애플에 직접 확인한 ID·이메일을 가입표(registerToken, 30분)에 담는다 — 가입 API는 이 가입표로만 가입시킨다.
   * 소셜 ID·이메일은 응답 본문에 따로 주지 않는다(서명한 가입표 안에만 — 서명이라 화면이 읽을 수는 있지만 고칠 수 없다).
   * 갱신 토큰(refresh_token)은 암호화한 값만 담아 가입 때 저장한다(네이버와 같음) — 가입 응답 토큰으로 바로 로그인하므로
   * "가입 뒤 첫 로그인 때 저장"을 기다리면 30일 안에 탈퇴한 계정은 애플 연결을 끊지 못했다(5.1.1(v), 12-22 검토).
   */
  private async buildRegisterRequiredError(
    aud: AudienceConst,
    appleId: string,
    appleEmail: string,
    refreshToken: string,
  ): Promise<BadRequestException> {
    const providerRefreshToken = this.encryptRefreshTokenForTicket(refreshToken);
    const registerToken = await this.jwtUtil.generateRegisterTicket({
      aud,
      provider: "apple",
      providerId: appleId,
      email: appleEmail,
      ...(providerRefreshToken ? { providerRefreshToken } : {}),
    });
    return new BadRequestException({
      message: AUTH_ERROR_MESSAGES.PHONE_VERIFICATION_REQUIRED,
      registerToken,
    });
  }

  /**
   * 애플 로그인 처리 (구매자)
   */
  async appleLogin(appleUserInfo: AppleUserInfo) {
    const {
      userInfo: { appleId, appleEmail },
      refreshToken,
    } = appleUserInfo;

    const consumer = await this.prisma.consumer.findUnique({ where: { appleId } });

    if (!consumer) {
      throw await this.buildRegisterRequiredError(
        AUDIENCE.CONSUMER,
        appleId,
        appleEmail,
        refreshToken,
      );
    }

    if (!consumer.isActive) {
      throw new ForbiddenException(AUTH_ERROR_MESSAGES.ACCOUNT_INACTIVE);
    }

    if (!consumer.phone || !consumer.isPhoneVerified) {
      throw await this.buildRegisterRequiredError(
        AUDIENCE.CONSUMER,
        appleId,
        appleEmail,
        refreshToken,
      );
    }

    return await this.prisma.$transaction(async (tx) => {
      const tokenPair = await this.jwtUtil.generateTokenPair({
        sub: consumer.id,
        aud: AUDIENCE.CONSUMER,
      });
      await tx.consumer.update({
        where: { id: consumer.id },
        data: {
          lastLoginAt: new Date(),
          // 재로그인 때도 최신 refresh_token으로 갱신 — 탈퇴 시 revoke가 항상 유효한 토큰을 쓰도록
          appleRefreshToken: this.tokenEncryptionUtil.encrypt(refreshToken),
        },
      });
      return { accessToken: tokenPair.accessToken, refreshToken: tokenPair.refreshToken };
    });
  }

  /**
   * 애플 로그인 처리 (판매자) — 손님과 같지만 Seller 테이블·aud seller
   */
  private async appleLoginSeller(appleUserInfo: AppleUserInfo) {
    const {
      userInfo: { appleId, appleEmail },
      refreshToken,
    } = appleUserInfo;

    const seller = await this.prisma.seller.findUnique({ where: { appleId } });

    if (!seller) {
      throw await this.buildRegisterRequiredError(
        AUDIENCE.SELLER,
        appleId,
        appleEmail,
        refreshToken,
      );
    }

    if (!seller.isActive) {
      throw new ForbiddenException(AUTH_ERROR_MESSAGES.ACCOUNT_INACTIVE);
    }

    if (!seller.phone || !seller.isPhoneVerified) {
      throw await this.buildRegisterRequiredError(
        AUDIENCE.SELLER,
        appleId,
        appleEmail,
        refreshToken,
      );
    }

    return await this.prisma.$transaction(async (tx) => {
      const tokenPair = await this.jwtUtil.generateTokenPair({
        sub: seller.id,
        aud: AUDIENCE.SELLER,
      });
      await tx.seller.update({
        where: { id: seller.id },
        data: {
          lastLoginAt: new Date(),
          // 재로그인 때도 최신 refresh_token으로 — 탈퇴 때 revoke가 늘 유효한 토큰을 쓰게
          appleRefreshToken: this.tokenEncryptionUtil.encrypt(refreshToken),
        },
      });
      return { accessToken: tokenPair.accessToken, refreshToken: tokenPair.refreshToken };
    });
  }

  /**
   * 애플 회원가입(구매자) — 휴대폰 `APPLE_REGISTRATION` 인증 완료 후에만 진행.
   * 로그인과 별개 호출이라 여기서도 code 교환을 다시 하지 않고, 로그인 때 서버가 확인한 `appleId`·`appleEmail`이 든
   * 가입표(registerToken)로만 가입한다 — `refresh_token`은 가입표에 담아 둔 암호문을 가입할 때 저장한다(탈퇴 때 끊기).
   * @throws ConflictException 이미 다른 애플과 연결된 번호 / 동일 번호 비애플 계정 / 이미 존재하는 appleId
   */
  async consumerAppleRegisterWithPhone(appleRegisterDto: AppleRegisterRequestDto) {
    const { phone, name, agreedToTerms, agreedToPrivacy, agreedToThirdParty, agreedToAge14 } =
      appleRegisterDto;
    const {
      providerId: appleId,
      email: appleEmail,
      providerRefreshToken,
    } = await this.jwtUtil.verifyRegisterTicket(appleRegisterDto.registerToken, {
      aud: AUDIENCE.CONSUMER,
      provider: "apple",
    });
    const trimmedName = name.trim();
    const normalizedPhone = PhoneUtil.normalizePhone(phone);

    if (!agreedToTerms || !agreedToPrivacy || !agreedToThirdParty || !agreedToAge14) {
      throw new BadRequestException(AUTH_ERROR_MESSAGES.REQUIRED_TERMS_NOT_AGREED);
    }

    const existing = await this.prisma.consumer.findUnique({ where: { appleId } });
    if (existing) {
      if (!existing.isActive) {
        throw new ForbiddenException(AUTH_ERROR_MESSAGES.ACCOUNT_INACTIVE);
      }
      throw new ConflictException(AUTH_ERROR_MESSAGES.APPLE_ID_ALREADY_EXISTS);
    }

    const isPhoneVerified = await this.authPhoneService.checkPhoneVerificationStatus(
      normalizedPhone,
      AUDIENCE.CONSUMER,
      PhoneVerificationPurpose.APPLE_REGISTRATION,
    );
    if (!isPhoneVerified) {
      throw new BadRequestException(AUTH_ERROR_MESSAGES.PHONE_VERIFICATION_REQUIRED);
    }

    const existingPhone = await this.prisma.consumer.findFirst({
      where: { phone: normalizedPhone },
    });
    if (existingPhone && !existingPhone.isActive) {
      throw new ForbiddenException(AUTH_ERROR_MESSAGES.ACCOUNT_INACTIVE);
    }

    // 이 번호로 이미 가입한 계정이 있으면 그 로그인 수단을 알린다(이름·번호·이메일은 가려서). 소셜 연결이 없는 계정이면 PHONE_ALREADY_EXISTS
    const phoneConflict = phoneTakenConflict(existingPhone, ["google", "kakao", "apple", "naver"]);
    if (phoneConflict) {
      throw phoneConflict;
    }

    return await this.prisma
      .$transaction(async (tx) => {
        const now = new Date();
        const row = await tx.consumer.create({
          data: {
            appleId,
            appleEmail,
            appleRefreshToken: providerRefreshToken ?? null,
            phone: normalizedPhone,
            name: trimmedName,
            nickname: buildInitialNickname(),
            isPhoneVerified: true,
            ageConfirmedAt: now, // 만 14세 확인 — 위에서 필수로 걸렀다(법무 LG-02)
            lastLoginAt: now,
          },
        });

        await this.termsService.recordConsumerAgreementsInTransaction(
          tx,
          row.id,
          appleRegisterDto.termsDocumentIds ?? [],
        );

        const tokenPair = await this.jwtUtil.generateTokenPair({
          sub: row.id,
          aud: AUDIENCE.CONSUMER,
        });
        return { accessToken: tokenPair.accessToken, refreshToken: tokenPair.refreshToken };
      })
      .catch((e: unknown) =>
        rethrowRegisterUniqueConflict(e, AUTH_ERROR_MESSAGES.APPLE_ID_ALREADY_EXISTS),
      );
  }

  /**
   * 애플 회원가입(판매자) — 휴대폰 `APPLE_REGISTRATION`(audience seller) 인증 완료 후에만.
   * 손님 가입과 같은 순서이고, 판매자 약관(이용약관·처리방침)·새 사장님 알림(기획 I-56)은 구글 판매자 가입과 같다.
   * `refresh_token`은 손님과 같이 가입표에 담아 둔 암호문을 가입할 때 저장한다(가입 API는 code 교환을 다시 하지 않음).
   */
  async sellerAppleRegisterWithPhone(dto: SellerAppleRegisterRequestDto) {
    const { phone, name, agreedToTerms, agreedToPrivacy, agreedToAge14 } = dto;
    const {
      providerId: appleId,
      email: appleEmail,
      providerRefreshToken,
    } = await this.jwtUtil.verifyRegisterTicket(dto.registerToken, {
      aud: AUDIENCE.SELLER,
      provider: "apple",
    });
    const trimmedName = name.trim();
    const normalizedPhone = PhoneUtil.normalizePhone(phone);

    if (!agreedToTerms || !agreedToPrivacy || !agreedToAge14) {
      throw new BadRequestException(AUTH_ERROR_MESSAGES.REQUIRED_TERMS_NOT_AGREED);
    }

    const existing = await this.prisma.seller.findUnique({ where: { appleId } });
    if (existing) {
      if (!existing.isActive) {
        throw new ForbiddenException(AUTH_ERROR_MESSAGES.ACCOUNT_INACTIVE);
      }
      throw new ConflictException(AUTH_ERROR_MESSAGES.APPLE_ID_ALREADY_EXISTS);
    }

    const isPhoneVerified = await this.authPhoneService.checkPhoneVerificationStatus(
      normalizedPhone,
      AUDIENCE.SELLER,
      PhoneVerificationPurpose.APPLE_REGISTRATION,
    );
    if (!isPhoneVerified) {
      throw new BadRequestException(AUTH_ERROR_MESSAGES.PHONE_VERIFICATION_REQUIRED);
    }

    const existingPhone = await this.prisma.seller.findFirst({
      where: { phone: normalizedPhone },
    });
    if (existingPhone && !existingPhone.isActive) {
      throw new ForbiddenException(AUTH_ERROR_MESSAGES.ACCOUNT_INACTIVE);
    }

    const phoneConflict = phoneTakenConflict(existingPhone, ["google", "kakao", "apple", "naver"]);
    if (phoneConflict) {
      throw phoneConflict;
    }

    const result = await this.prisma
      .$transaction(async (tx) => {
        const now = new Date();
        const row = await tx.seller.create({
          data: {
            appleId,
            appleEmail,
            appleRefreshToken: providerRefreshToken ?? null,
            phone: normalizedPhone,
            name: trimmedName,
            nickname: buildInitialNickname(),
            isPhoneVerified: true,
            ageConfirmedAt: now, // 만 14세 확인 — 위에서 필수로 걸렀다(법무 LG-02)
            lastLoginAt: now,
            sellerVerificationStatus: "REGISTERED",
          },
        });

        await this.termsService.recordSellerAgreementsInTransaction(
          tx,
          row.id,
          dto.termsDocumentIds ?? [],
        );

        const tokenPair = await this.jwtUtil.generateTokenPair({
          sub: row.id,
          aud: AUDIENCE.SELLER,
        });
        return {
          accessToken: tokenPair.accessToken,
          refreshToken: tokenPair.refreshToken,
          sellerId: row.id,
          createdAt: row.createdAt,
        };
      })
      .catch((e: unknown) =>
        rethrowRegisterUniqueConflict(e, AUTH_ERROR_MESSAGES.APPLE_ID_ALREADY_EXISTS),
      );

    // 새 사장님 가입을 운영자에게 바로 알린다(기획 I-56). 실패해도 가입은 그대로
    void this.opsAlert.notifyNewSeller({
      id: result.sellerId,
      method: "APPLE",
      createdAt: result.createdAt,
    });
    return { accessToken: result.accessToken, refreshToken: result.refreshToken };
  }

  /**
   * 탈퇴 시 Apple 가이드라인 5.1.1(v) 대응 — 저장해둔 `refresh_token`으로 `/auth/revoke` 호출.
   * 이미 revoke됐거나 애초에 저장된 토큰이 없어도(과거 데이터) 탈퇴 자체를 막지 않습니다 — 로그만 남깁니다.
   */
  async revokeToken(encryptedRefreshToken: string): Promise<void> {
    try {
      const refreshToken = this.tokenEncryptionUtil.decrypt(encryptedRefreshToken);
      const res = await this.httpClient.post(
        `${APPLE_ISSUER}/auth/revoke`,
        new URLSearchParams({
          client_id: this.clientId,
          client_secret: this.buildClientSecret(),
          token: refreshToken,
          token_type_hint: "refresh_token",
        }),
        { headers: { "Content-Type": "application/x-www-form-urlencoded" } },
      );
      // httpClient는 4xx에 던지지 않는다(validateStatus < 500) — 애플이 400(invalid_client·invalid_grant)을 줘도
      // 조용히 지나가 끊겼는지 몰랐다(12-22 검토). 성공은 200뿐
      if (res.status !== 200) {
        const failure = {
          provider: "apple",
          module: "auth-apple-oauth",
          operation: "revoke",
          ...ExternalApiErrorUtil.fromResponseBody(res.data, res.status),
        };
        ExternalApiErrorUtil.reportFailure(
          failure,
          ExternalApiErrorUtil.createFailureError(failure, `http_${res.status}`),
        );
      }
    } catch (error: any) {
      const failure = {
        provider: "apple",
        module: "auth-apple-oauth",
        operation: "revoke",
        ...ExternalApiErrorUtil.fromAxiosError(error ?? {}),
      };
      ExternalApiErrorUtil.reportFailure(failure, error);
    }
  }
}
