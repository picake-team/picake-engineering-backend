import { OpsAlertService } from "@apps/backend/modules/ops-alert/ops-alert.service";
import { BadRequestException, ForbiddenException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { JwtService } from "@nestjs/jwt";
import { Test } from "@nestjs/testing";
import axios from "axios";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { mockDeep } from "vitest-mock-extended";

import { PrismaService } from "@apps/backend/infra/database/prisma.service";
import { AUDIENCE, AUTH_ERROR_MESSAGES } from "@apps/backend/modules/auth/constants/auth.constants";
import { AuthPhoneService } from "@apps/backend/modules/auth/services/auth-phone.service";
import { JwtUtil } from "@apps/backend/modules/auth/utils/jwt.util";
import { TermsService } from "@apps/backend/modules/terms/terms.service";

import { AuthGoogleOauthService } from "./auth-google-oauth.service";

vi.mock("axios", () => ({
  default: { create: vi.fn() },
}));

describe("AuthGoogleOauthService.consumerGoogleLoginWithCode", () => {
  const httpClientMock = { post: vi.fn(), get: vi.fn() };
  const prismaMock = mockDeep<PrismaService>();
  const jwtUtilMock = { generateTokenPair: vi.fn(), generateRegisterTicket: vi.fn() };

  let service: AuthGoogleOauthService;

  beforeEach(async () => {
    vi.clearAllMocks();
    vi.mocked(axios.create).mockReturnValue(httpClientMock as any);
    prismaMock.$transaction.mockImplementation((fn: any) => fn(prismaMock));
    jwtUtilMock.generateRegisterTicket.mockResolvedValue("test-register-ticket");
    jwtUtilMock.generateTokenPair.mockResolvedValue({
      accessToken: "test-access-token",
      refreshToken: "test-refresh-token",
    });

    const configServiceMock: Partial<ConfigService> = {
      get: vi.fn((key: string) => {
        const values: Record<string, string> = {
          GOOGLE_CLIENT_ID: "google-client-id",
          GOOGLE_CLIENT_SECRET: "google-client-secret",
          GOOGLE_CLIENT_ID_SELLER: "google-client-id-seller",
          GOOGLE_CLIENT_SECRET_SELLER: "google-client-secret-seller",
          PUBLIC_USER_DOMAIN: "https://picakes.com",
          PUBLIC_SELLER_DOMAIN: "https://seller.picakes.com",
        };
        return values[key];
      }) as any,
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        AuthGoogleOauthService,
        { provide: PrismaService, useValue: prismaMock },
        { provide: JwtUtil, useValue: jwtUtilMock },
        { provide: ConfigService, useValue: configServiceMock },
        { provide: AuthPhoneService, useValue: {} },
        { provide: TermsService, useValue: {} },
        { provide: OpsAlertService, useValue: { notifyNewSeller: vi.fn() } },
      ],
    }).compile();

    service = moduleRef.get(AuthGoogleOauthService);
  });

  function mockSuccessfulTokenExchange() {
    httpClientMock.post.mockResolvedValue({
      data: { access_token: "google-access-token", token_type: "Bearer" },
      status: 200,
    });
    httpClientMock.get.mockResolvedValue({
      data: { id: "google-user-1", email: "user@gmail.com" },
      status: 200,
    });
  }

  it("가입된 활성 회원이 구글 토큰 교환에 성공하면 자체 토큰 쌍을 발급한다", async () => {
    mockSuccessfulTokenExchange();
    prismaMock.consumer.findUnique.mockResolvedValue({
      id: "consumer-1",
      googleId: "google-user-1",
      isActive: true,
      phone: "01012345678",
      isPhoneVerified: true,
    } as any);

    const result = await service.consumerGoogleLoginWithCode({ code: "auth-code" });

    expect(result).toEqual({
      accessToken: "test-access-token",
      refreshToken: "test-refresh-token",
    });
    expect(prismaMock.consumer.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "consumer-1" } }),
    );
  });

  it("구글 토큰 응답에 access_token이 없으면 토큰 교환 실패 예외를 던진다", async () => {
    httpClientMock.post.mockResolvedValue({ data: {}, status: 200 });

    await expect(service.consumerGoogleLoginWithCode({ code: "auth-code" })).rejects.toThrow(
      AUTH_ERROR_MESSAGES.GOOGLE_OAUTH_TOKEN_EXCHANGE_FAILED,
    );
    expect(httpClientMock.get).not.toHaveBeenCalled();
  });

  it("구글 사용자 정보에 id 또는 email이 없으면 토큰 교환 실패 예외를 던진다", async () => {
    httpClientMock.post.mockResolvedValue({
      data: { access_token: "google-access-token" },
      status: 200,
    });
    httpClientMock.get.mockResolvedValue({ data: { id: "google-user-1" }, status: 200 });

    await expect(service.consumerGoogleLoginWithCode({ code: "auth-code" })).rejects.toThrow(
      AUTH_ERROR_MESSAGES.GOOGLE_OAUTH_TOKEN_EXCHANGE_FAILED,
    );
  });

  it("가입되지 않은 구글 계정이면 휴대폰 인증(가입) 필요 예외를 던진다", async () => {
    mockSuccessfulTokenExchange();
    prismaMock.consumer.findUnique.mockResolvedValue(null);

    await expect(service.consumerGoogleLoginWithCode({ code: "auth-code" })).rejects.toMatchObject({
      response: expect.objectContaining({
        message: AUTH_ERROR_MESSAGES.PHONE_VERIFICATION_REQUIRED,
        registerToken: "test-register-ticket",
      }),
    });
    // 가입표에는 서버가 구글에 확인한 값만 담는다(손님용)
    expect(jwtUtilMock.generateRegisterTicket).toHaveBeenCalledWith(
      expect.objectContaining({ aud: "consumer", provider: "google" }),
    );
    // 구글이 이름을 안 주면 가입표에도 이름이 없다(가입 화면은 빈 칸)
    expect(jwtUtilMock.generateRegisterTicket.mock.calls[0][0]).not.toHaveProperty("name");
  });

  it("구글이 준 이름을 가입표에 담는다(가입 화면 이름 칸 미리 채우기)", async () => {
    httpClientMock.post.mockResolvedValue({
      data: { access_token: "google-access-token", token_type: "Bearer" },
      status: 200,
    });
    httpClientMock.get.mockResolvedValue({
      data: { id: "google-user-1", email: "user@gmail.com", name: "  홍길동 " },
      status: 200,
    });
    prismaMock.consumer.findUnique.mockResolvedValue(null);

    await expect(service.consumerGoogleLoginWithCode({ code: "auth-code" })).rejects.toMatchObject({
      response: expect.objectContaining({ registerToken: "test-register-ticket" }),
    });
    expect(jwtUtilMock.generateRegisterTicket).toHaveBeenCalledWith({
      aud: "consumer",
      provider: "google",
      providerId: "google-user-1",
      email: "user@gmail.com",
      name: "홍길동",
    });
  });

  it("구글 이름이 50자를 넘으면 가입표에 담지 않는다(가입 화면 이름 칸 규칙)", async () => {
    httpClientMock.post.mockResolvedValue({
      data: { access_token: "google-access-token", token_type: "Bearer" },
      status: 200,
    });
    httpClientMock.get.mockResolvedValue({
      data: { id: "google-user-1", email: "user@gmail.com", name: "가".repeat(51) },
      status: 200,
    });
    prismaMock.consumer.findUnique.mockResolvedValue(null);

    await expect(service.consumerGoogleLoginWithCode({ code: "auth-code" })).rejects.toMatchObject({
      response: expect.objectContaining({ registerToken: "test-register-ticket" }),
    });
    expect(jwtUtilMock.generateRegisterTicket.mock.calls[0][0]).not.toHaveProperty("name");
  });

  it("비활성화된 계정은 로그인이 거부된다", async () => {
    mockSuccessfulTokenExchange();
    prismaMock.consumer.findUnique.mockResolvedValue({
      id: "consumer-1",
      googleId: "google-user-1",
      isActive: false,
      phone: "01012345678",
      isPhoneVerified: true,
    } as any);

    await expect(service.consumerGoogleLoginWithCode({ code: "auth-code" })).rejects.toThrow(
      ForbiddenException,
    );
  });

  it("휴대폰 인증이 안 된 계정은 인증 필요 예외를 던진다", async () => {
    mockSuccessfulTokenExchange();
    prismaMock.consumer.findUnique.mockResolvedValue({
      id: "consumer-1",
      googleId: "google-user-1",
      isActive: true,
      phone: "01012345678",
      isPhoneVerified: false,
    } as any);

    await expect(service.consumerGoogleLoginWithCode({ code: "auth-code" })).rejects.toThrow(
      BadRequestException,
    );
  });
});

describe("AuthGoogleOauthService.consumerGoogleRegisterWithPhone — 이미 가입한 번호", () => {
  const prismaMock = mockDeep<PrismaService>();
  const phoneServiceMock = { checkPhoneVerificationStatus: vi.fn().mockResolvedValue(true) };
  const jwtUtil = new JwtUtil(new JwtService({ secret: "test-secret" }), {} as ConfigService);
  let service: AuthGoogleOauthService;

  beforeEach(async () => {
    vi.clearAllMocks();
    vi.mocked(axios.create).mockReturnValue({ post: vi.fn(), get: vi.fn() } as any);
    phoneServiceMock.checkPhoneVerificationStatus.mockResolvedValue(true);
    const moduleRef = await Test.createTestingModule({
      providers: [
        AuthGoogleOauthService,
        { provide: PrismaService, useValue: prismaMock },
        { provide: JwtUtil, useValue: jwtUtil },
        { provide: ConfigService, useValue: { get: vi.fn(() => "x") } },
        { provide: AuthPhoneService, useValue: phoneServiceMock },
        { provide: TermsService, useValue: {} },
        { provide: OpsAlertService, useValue: { notifyNewSeller: vi.fn() } },
      ],
    }).compile();
    service = moduleRef.get(AuthGoogleOauthService);
  });

  it("번호가 다른 구글 계정으로 가입돼 있으면 그 구글 이메일을 가려서 알려 준다(구글 계정이 여럿인 손님용)", async () => {
    prismaMock.consumer.findUnique.mockResolvedValue(null);
    prismaMock.consumer.findFirst.mockResolvedValue({
      isActive: true,
      googleId: "google-old",
      googleEmail: "picakeowner@gmail.com",
      kakaoId: null,
      name: "홍길동",
      phone: "01012345678",
    } as any);

    await expect(
      service.consumerGoogleRegisterWithPhone({
        registerToken: await jwtUtil.generateRegisterTicket({
          aud: AUDIENCE.CONSUMER,
          provider: "google",
          providerId: "google-new",
          email: "other@gmail.com",
        }),
        phone: "010-1234-5678",
        name: "홍길동",
        agreedToTerms: true,
        agreedToPrivacy: true,
        agreedToThirdParty: true,
        agreedToAge14: true,
      } as any),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        message: AUTH_ERROR_MESSAGES.PHONE_GOOGLE_ACCOUNT_EXISTS,
        email: "pi***er@gmail.com",
      }),
    });
  });
});
