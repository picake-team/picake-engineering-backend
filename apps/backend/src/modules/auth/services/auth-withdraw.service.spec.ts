import { BadRequestException, NotFoundException } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { mockDeep } from "vitest-mock-extended";

import { PrismaService } from "@apps/backend/infra/database/prisma.service";
import {
  AUDIENCE,
  AUTH_ERROR_MESSAGES,
  REVIEW_LOGIN_ACCOUNT_PHONE_MARKER,
  SELLER_REVIEW_ACCOUNT_PHONE_MARKER,
} from "@apps/backend/modules/auth/constants/auth.constants";
import {
  ORDER_STATUSES_BLOCKING_ACCOUNT_WITHDRAWAL,
  OrderStatus,
} from "@apps/backend/modules/order/constants/order.constants";
import { REVIEW_STORE_BUSINESS_NO } from "@apps/backend/modules/store/constants/store.constants";
import { AuthAppleOauthService } from "@apps/backend/modules/auth/services/auth-apple-oauth.service";
import { AuthKakaoOauthService } from "@apps/backend/modules/auth/services/auth-kakao-oauth.service";
import { AuthNaverOauthService } from "@apps/backend/modules/auth/services/auth-naver-oauth.service";

import { AFTER_WITHDRAWAL_WAIT_MS, AuthWithdrawService } from "./auth-withdraw.service";
import { QuoteRequestCleanupService } from "@apps/backend/modules/quote-request/services/quote-request-cleanup.service";
import { ChatCleanupService } from "@apps/backend/modules/chat/services/chat-cleanup.service";
import { ManualOrderService } from "@apps/backend/modules/manual-order/services/manual-order.service";
import { UploadService } from "@apps/backend/modules/upload/upload.service";

describe("AuthWithdrawService.withdraw", () => {
  const prismaMock = mockDeep<PrismaService>();
  const authAppleOauthServiceMock = { revokeToken: vi.fn() };
  const authKakaoOauthServiceMock = { unlink: vi.fn() };
  const authNaverOauthServiceMock = { revoke: vi.fn() };
  const quoteCleanupMock = {
    deleteAllForConsumer: vi.fn().mockResolvedValue({ requests: 0, photoUrls: [] as string[] }),
  };
  const chatCleanupMock = {
    deleteAllForConsumer: vi.fn().mockResolvedValue({ messages: 0, photoUrls: [] as string[] }),
  };
  const manualOrderMock = {
    deleteAllForSeller: vi.fn().mockResolvedValue({ orders: 0, photos: 0 }),
  };
  const uploadMock = { deleteFilesByUrl: vi.fn().mockResolvedValue(1) };

  let service: AuthWithdrawService;

  beforeEach(async () => {
    vi.clearAllMocks();
    prismaMock.order.count.mockResolvedValue(0);
    prismaMock.consumer.updateMany.mockResolvedValue({ count: 1 });
    prismaMock.seller.updateMany.mockResolvedValue({ count: 1 });
    // 나눠 보관할 주문·정리할 스토어 없음(실제로 옮기고 비우는 것은 auth-withdraw.retention.integration.test.ts)
    prismaMock.order.findMany.mockResolvedValue([]);
    prismaMock.store.findMany.mockResolvedValue([]);
    // 지운 상품·가게 하트(DELETE … RETURNING)
    prismaMock.$queryRaw.mockResolvedValue([]);
    // 트랜잭션은 같은 목으로 바로 돌린다
    prismaMock.$transaction.mockImplementation((async (work: any) => work(prismaMock)) as any);

    const moduleRef = await Test.createTestingModule({
      providers: [
        AuthWithdrawService,
        { provide: PrismaService, useValue: prismaMock },
        { provide: AuthAppleOauthService, useValue: authAppleOauthServiceMock },
        { provide: AuthKakaoOauthService, useValue: authKakaoOauthServiceMock },
        { provide: AuthNaverOauthService, useValue: authNaverOauthServiceMock },
        { provide: QuoteRequestCleanupService, useValue: quoteCleanupMock },
        { provide: ChatCleanupService, useValue: chatCleanupMock },
        { provide: ManualOrderService, useValue: manualOrderMock },
        { provide: UploadService, useValue: uploadMock },
      ],
    }).compile();

    service = moduleRef.get(AuthWithdrawService);
  });

  describe("consumer", () => {
    it("탈퇴하면 프로필 사진 파일도 계정 행을 비운 뒤에 지운다(처리방침 탈퇴 후 즉시 파기)", async () => {
      prismaMock.consumer.findUnique.mockResolvedValue({
        id: "consumer-1",
        withdrawnAt: null,
        profileImageUrl: "https://cdn.example.com/uploads/me.jpg",
        appleRefreshToken: null,
      } as any);
      const order: string[] = [];
      prismaMock.consumer.update.mockImplementation((() => {
        order.push("update");
        return Promise.resolve({});
      }) as any);
      uploadMock.deleteFilesByUrl.mockImplementation(async () => {
        order.push("delete");
        return 1;
      });

      await service.withdraw(AUDIENCE.CONSUMER, "consumer-1", "탈퇴 사유");

      expect(uploadMock.deleteFilesByUrl).toHaveBeenCalledWith([
        "https://cdn.example.com/uploads/me.jpg",
      ]);
      expect(order).toEqual(["update", "delete"]);
    });

    it("프로필 사진 지우기가 실패해도 탈퇴는 끝난다", async () => {
      prismaMock.consumer.findUnique.mockResolvedValue({
        id: "consumer-1",
        withdrawnAt: null,
        profileImageUrl: "https://cdn.example.com/uploads/me.jpg",
        appleRefreshToken: null,
      } as any);
      uploadMock.deleteFilesByUrl.mockRejectedValueOnce(new Error("db down"));

      await expect(
        service.withdraw(AUDIENCE.CONSUMER, "consumer-1", "탈퇴 사유"),
      ).resolves.toBeUndefined();
      expect(prismaMock.consumer.update).toHaveBeenCalled();
    });

    it("견적·채팅 사진 파일은 계정을 비운 뒤에 한꺼번에 지운다(느린 S3에 걸려 반쯤 탈퇴한 계정이 남지 않게)", async () => {
      prismaMock.consumer.findUnique.mockResolvedValue({
        id: "consumer-1",
        phone: "01012345678",
        withdrawnAt: null,
        profileImageUrl: "https://cdn.example.com/uploads/me.jpg",
        appleRefreshToken: null,
      } as any);
      quoteCleanupMock.deleteAllForConsumer.mockResolvedValueOnce({
        requests: 1,
        photoUrls: ["https://cdn.example.com/uploads/quote.jpg"],
      });
      chatCleanupMock.deleteAllForConsumer.mockResolvedValueOnce({
        messages: 1,
        photoUrls: ["https://cdn.example.com/uploads/chat.jpg"],
      });
      const order: string[] = [];
      prismaMock.consumer.update.mockImplementation((() => {
        order.push("update");
        return Promise.resolve({});
      }) as any);
      uploadMock.deleteFilesByUrl.mockImplementation(async () => {
        order.push("delete");
        return 3;
      });

      await service.withdraw(AUDIENCE.CONSUMER, "consumer-1", "탈퇴 사유");

      expect(order).toEqual(["update", "delete"]);
      expect(uploadMock.deleteFilesByUrl).toHaveBeenCalledWith([
        "https://cdn.example.com/uploads/me.jpg",
        "https://cdn.example.com/uploads/quote.jpg",
        "https://cdn.example.com/uploads/chat.jpg",
      ]);
    });

    it("문자 인증 기록에 남은 원래 번호도 지운다(처리방침 탈퇴 후 즉시 파기). 하루 한도를 세는 줄은 남긴다", async () => {
      prismaMock.consumer.findUnique.mockResolvedValue({
        id: "consumer-1",
        phone: "01012345678",
        withdrawnAt: null,
        appleRefreshToken: null,
      } as any);

      await service.withdraw(AUDIENCE.CONSUMER, "consumer-1", "탈퇴 사유");

      expect(prismaMock.phoneVerification.updateMany).toHaveBeenCalledWith({
        where: { phone: "01012345678" },
        data: { phone: "withdrawn_consumer-1", verificationCode: "" },
      });
      expect(prismaMock.phoneVerification.deleteMany).not.toHaveBeenCalled();
    });

    it("탈퇴하면 견적 요청을 지운다(주문과 달리 보관 의무 없음)", async () => {
      prismaMock.consumer.findUnique.mockResolvedValue({
        id: "consumer-1",
        withdrawnAt: null,
        appleRefreshToken: null,
      } as any);

      await service.withdraw(AUDIENCE.CONSUMER, "consumer-1", "탈퇴 사유");

      expect(quoteCleanupMock.deleteAllForConsumer).toHaveBeenCalledWith("consumer-1", prismaMock);
      // 채팅 글·사진도 탈퇴 즉시 지운다(기획 I-11)
      expect(chatCleanupMock.deleteAllForConsumer).toHaveBeenCalledWith("consumer-1", {
        db: prismaMock,
      });
      // 디자인 모음 좋아요도 지운다(기획 I-112, 디자인별 좋아요 수에서 빠지게)
      expect(prismaMock.designLike.deleteMany).toHaveBeenCalledWith({
        where: { consumerId: "consumer-1" },
      });
      expect(prismaMock.consumer.update).toHaveBeenCalled();
    });

    it("진행 중인 주문 때문에 탈퇴를 막으면 견적 요청도 지우지 않는다", async () => {
      prismaMock.consumer.findUnique.mockResolvedValue({
        id: "consumer-1",
        withdrawnAt: null,
        appleRefreshToken: null,
      } as any);
      prismaMock.order.count.mockResolvedValue(1);

      await expect(
        service.withdraw(AUDIENCE.CONSUMER, "consumer-1", "탈퇴 사유"),
      ).rejects.toThrow();
      expect(quoteCleanupMock.deleteAllForConsumer).not.toHaveBeenCalled();
      expect(chatCleanupMock.deleteAllForConsumer).not.toHaveBeenCalled();
      expect(prismaMock.designLike.deleteMany).not.toHaveBeenCalled();
    });

    it("계정이 없으면 NotFoundException을 던진다", async () => {
      prismaMock.consumer.findUnique.mockResolvedValue(null);

      await expect(service.withdraw(AUDIENCE.CONSUMER, "consumer-1", "탈퇴 사유")).rejects.toThrow(
        NotFoundException,
      );
      expect(prismaMock.consumer.update).not.toHaveBeenCalled();
    });

    it("이미 탈퇴된 계정이면 다시 익명화하지 않고 NotFoundException을 던진다", async () => {
      prismaMock.consumer.findUnique.mockResolvedValue({
        id: "consumer-1",
        withdrawnAt: new Date("2026-01-01"),
        appleRefreshToken: null,
      } as any);

      await expect(service.withdraw(AUDIENCE.CONSUMER, "consumer-1", "탈퇴 사유")).rejects.toThrow(
        NotFoundException,
      );
      expect(prismaMock.consumer.update).not.toHaveBeenCalled();
    });

    it("진행 중인 주문이 있으면 탈퇴를 막는다", async () => {
      prismaMock.consumer.findUnique.mockResolvedValue({
        id: "consumer-1",
        withdrawnAt: null,
        appleRefreshToken: null,
      } as any);
      prismaMock.order.count.mockResolvedValue(1);

      await expect(service.withdraw(AUDIENCE.CONSUMER, "consumer-1", "탈퇴 사유")).rejects.toThrow(
        new BadRequestException(AUTH_ERROR_MESSAGES.WITHDRAW_BLOCKED_ACTIVE_ORDERS),
      );
      expect(prismaMock.consumer.update).not.toHaveBeenCalled();
    });

    it("손님 앱 심사용 계정은 진행 중 예약이 있어도 탈퇴하고 그 예약을 취소로 돌린다(App Store 5.1.1(v))", async () => {
      prismaMock.consumer.findUnique.mockResolvedValue({
        id: "consumer-review",
        phone: REVIEW_LOGIN_ACCOUNT_PHONE_MARKER,
        withdrawnAt: null,
        appleRefreshToken: null,
      } as any);
      prismaMock.order.count.mockResolvedValue(2);

      await service.withdraw(AUDIENCE.CONSUMER, "consumer-review", "심사 확인");

      expect(prismaMock.order.count).not.toHaveBeenCalled();
      expect(prismaMock.order.updateMany).toHaveBeenCalledWith({
        where: {
          consumerId: "consumer-review",
          orderStatus: { in: ORDER_STATUSES_BLOCKING_ACCOUNT_WITHDRAWAL },
        },
        data: expect.objectContaining({ orderStatus: OrderStatus.CANCEL_COMPLETED }),
      });
      expect(prismaMock.consumer.update).toHaveBeenCalled();
    });

    it("일반 손님은 진행 중 예약을 건드리지 않고 탈퇴를 막는다", async () => {
      prismaMock.consumer.findUnique.mockResolvedValue({
        id: "consumer-1",
        phone: "01012345678",
        withdrawnAt: null,
        appleRefreshToken: null,
      } as any);
      prismaMock.order.count.mockResolvedValue(1);

      await expect(service.withdraw(AUDIENCE.CONSUMER, "consumer-1", "탈퇴 사유")).rejects.toThrow(
        new BadRequestException(AUTH_ERROR_MESSAGES.WITHDRAW_BLOCKED_ACTIVE_ORDERS),
      );
      expect(prismaMock.order.updateMany).not.toHaveBeenCalled();
    });

    it("정상 탈퇴 시 식별 정보를 파기하고 phone을 재사용 불가능한 값으로 치환한다", async () => {
      prismaMock.consumer.findUnique.mockResolvedValue({
        id: "consumer-1",
        withdrawnAt: null,
        appleRefreshToken: null,
      } as any);

      await service.withdraw(AUDIENCE.CONSUMER, "consumer-1", "서비스 불만족");

      expect(prismaMock.consumer.update).toHaveBeenCalledWith({
        where: { id: "consumer-1" },
        data: expect.objectContaining({
          isActive: false,
          phone: "withdrawn_consumer-1",
          isPhoneVerified: false,
          name: null,
          nickname: null,
          googleId: null,
          kakaoId: null,
          appleId: null,
          appleEmail: null,
          appleRefreshToken: null,
          naverId: null,
          naverRefreshToken: null,
          withdrawReason: "서비스 불만족",
        }),
      });
      expect(authAppleOauthServiceMock.revokeToken).not.toHaveBeenCalled();
    });

    it("애플 해지가 오래 걸려도 3초만 기다리고 탈퇴 응답을 준다(화면이 10초에 끊어 '탈퇴 실패'로 보이던 것, 12-23)", async () => {
      vi.useFakeTimers();
      try {
        prismaMock.consumer.findUnique.mockResolvedValue({
          id: "consumer-1",
          withdrawnAt: null,
          profileImageUrl: "https://cdn.example.com/uploads/me.jpg",
          appleRefreshToken: "encrypted-refresh-token",
        } as any);
        authAppleOauthServiceMock.revokeToken.mockReturnValueOnce(new Promise(() => undefined));
        uploadMock.deleteFilesByUrl.mockReturnValueOnce(new Promise(() => undefined));

        let finished = false;
        const withdrawing = service
          .withdraw(AUDIENCE.CONSUMER, "consumer-1", "탈퇴 사유")
          .then(() => {
            finished = true;
          });
        await vi.advanceTimersByTimeAsync(AFTER_WITHDRAWAL_WAIT_MS * 2);
        await withdrawing;

        expect(finished).toBe(true);
        expect(prismaMock.consumer.update).toHaveBeenCalled();
        expect(authAppleOauthServiceMock.revokeToken).toHaveBeenCalledWith(
          "encrypted-refresh-token",
        );
      } finally {
        vi.useRealTimers();
      }
    });

    it("Apple refresh_token이 저장되어 있으면 탈퇴 시 revoke를 호출한다 (Apple 가이드라인 5.1.1(v))", async () => {
      prismaMock.consumer.findUnique.mockResolvedValue({
        id: "consumer-1",
        withdrawnAt: null,
        appleRefreshToken: "encrypted-refresh-token",
      } as any);

      await service.withdraw(AUDIENCE.CONSUMER, "consumer-1", "탈퇴 사유");

      expect(authAppleOauthServiceMock.revokeToken).toHaveBeenCalledWith("encrypted-refresh-token");
      expect(prismaMock.consumer.update).toHaveBeenCalled();
    });
  });

  describe("카카오 연결 끊기", () => {
    it("카카오로 가입한 손님은 탈퇴할 때 카카오 연결을 끊는다", async () => {
      prismaMock.consumer.findUnique.mockResolvedValue({
        id: "consumer-1",
        withdrawnAt: null,
        appleRefreshToken: null,
        kakaoId: "4001",
      } as any);

      await service.withdraw(AUDIENCE.CONSUMER, "consumer-1", "탈퇴 사유");

      expect(authKakaoOauthServiceMock.unlink).toHaveBeenCalledWith(AUDIENCE.CONSUMER, "4001");
      expect(prismaMock.consumer.update).toHaveBeenCalled();
    });

    it("카카오로 가입한 사장님도 끊는다", async () => {
      prismaMock.seller.findUnique.mockResolvedValue({
        id: "seller-1",
        withdrawnAt: null,
        phone: "01012345678",
        kakaoId: "5001",
      } as any);

      await service.withdraw(AUDIENCE.SELLER, "seller-1", "탈퇴 사유");

      expect(authKakaoOauthServiceMock.unlink).toHaveBeenCalledWith(AUDIENCE.SELLER, "5001");
    });

    it("같은 카카오로 가입한 사장님 계정이 있으면 손님이 탈퇴해도 끊지 않는다(같은 카카오 앱)", async () => {
      prismaMock.consumer.findUnique.mockResolvedValue({
        id: "consumer-1",
        withdrawnAt: null,
        appleRefreshToken: null,
        kakaoId: "4001",
      } as any);
      prismaMock.seller.findFirst.mockResolvedValue({ id: "seller-9" } as any);

      await service.withdraw(AUDIENCE.CONSUMER, "consumer-1", "탈퇴 사유");

      expect(prismaMock.consumer.update).toHaveBeenCalled();
      expect(authKakaoOauthServiceMock.unlink).not.toHaveBeenCalled();
    });

    it("같은 카카오로 가입한 손님 계정이 있으면 사장님이 탈퇴해도 끊지 않는다", async () => {
      prismaMock.seller.findUnique.mockResolvedValue({
        id: "seller-1",
        withdrawnAt: null,
        phone: "01012345678",
        kakaoId: "5001",
      } as any);
      prismaMock.consumer.findFirst.mockResolvedValue({ id: "consumer-9" } as any);

      await service.withdraw(AUDIENCE.SELLER, "seller-1", "탈퇴 사유");

      expect(prismaMock.seller.update).toHaveBeenCalled();
      expect(authKakaoOauthServiceMock.unlink).not.toHaveBeenCalled();
    });

    it("연결 끊기·애플 해지는 DB에서 탈퇴 처리를 마친 뒤에 한다(먼저 끊고 저장이 실패하면 반쯤 탈퇴)", async () => {
      prismaMock.consumer.findUnique.mockResolvedValue({
        id: "consumer-1",
        withdrawnAt: null,
        appleRefreshToken: "enc-refresh",
        kakaoId: "4001",
      } as any);
      prismaMock.seller.findFirst.mockResolvedValue(null);

      await service.withdraw(AUDIENCE.CONSUMER, "consumer-1", "탈퇴 사유");

      const updateOrder = prismaMock.consumer.update.mock.invocationCallOrder[0];
      expect(authKakaoOauthServiceMock.unlink.mock.invocationCallOrder[0]).toBeGreaterThan(
        updateOrder,
      );
      expect(authAppleOauthServiceMock.revokeToken.mock.invocationCallOrder[0]).toBeGreaterThan(
        updateOrder,
      );
    });

    it("탈퇴를 마친 뒤 다른 역할 계정 확인(DB)이 실패해도 탈퇴는 성공으로 끝난다(500 아님)", async () => {
      prismaMock.consumer.findUnique.mockResolvedValue({
        id: "consumer-1",
        withdrawnAt: null,
        appleRefreshToken: null,
        kakaoId: "kakao-1",
        naverId: null,
        naverRefreshToken: null,
      } as any);
      prismaMock.consumer.update.mockResolvedValue({} as any);
      prismaMock.seller.findFirst.mockRejectedValue(new Error("db down"));

      await expect(
        service.withdraw(AUDIENCE.CONSUMER, "consumer-1", "이유"),
      ).resolves.toBeUndefined();
      expect(prismaMock.consumer.update).toHaveBeenCalled();
      expect(authKakaoOauthServiceMock.unlink).not.toHaveBeenCalled();
    });

    it("사장님도 탈퇴 뒤 확인이 실패하면 성공으로 끝난다", async () => {
      prismaMock.seller.findUnique.mockResolvedValue({
        id: "seller-1",
        withdrawnAt: null,
        phone: "01011112222",
        kakaoId: null,
        naverId: "naver-1",
        naverRefreshToken: "enc",
      } as any);
      prismaMock.store.findMany.mockResolvedValue([] as any);
      prismaMock.seller.update.mockResolvedValue({} as any);
      prismaMock.consumer.findFirst.mockRejectedValue(new Error("db down"));

      await expect(service.withdraw(AUDIENCE.SELLER, "seller-1", "이유")).resolves.toBeUndefined();
      expect(prismaMock.seller.update).toHaveBeenCalled();
      expect(authNaverOauthServiceMock.revoke).not.toHaveBeenCalled();
    });

    it("DB 저장이 실패하면 연결을 끊지 않는다", async () => {
      prismaMock.consumer.findUnique.mockResolvedValue({
        id: "consumer-1",
        withdrawnAt: null,
        appleRefreshToken: null,
        kakaoId: "4001",
      } as any);
      prismaMock.consumer.update.mockRejectedValueOnce(new Error("db down"));

      await expect(
        service.withdraw(AUDIENCE.CONSUMER, "consumer-1", "탈퇴 사유"),
      ).rejects.toThrow();
      expect(authKakaoOauthServiceMock.unlink).not.toHaveBeenCalled();
    });

    it("카카오 계정이 없거나 진행 중인 주문으로 탈퇴가 막히면 끊지 않는다", async () => {
      prismaMock.consumer.findUnique.mockResolvedValue({
        id: "consumer-1",
        withdrawnAt: null,
        appleRefreshToken: null,
        kakaoId: null,
      } as any);
      await service.withdraw(AUDIENCE.CONSUMER, "consumer-1", "탈퇴 사유");

      prismaMock.consumer.findUnique.mockResolvedValue({
        id: "consumer-2",
        withdrawnAt: null,
        appleRefreshToken: null,
        kakaoId: "4002",
      } as any);
      prismaMock.order.count.mockResolvedValue(1);
      await expect(
        service.withdraw(AUDIENCE.CONSUMER, "consumer-2", "탈퇴 사유"),
      ).rejects.toThrow();

      expect(authKakaoOauthServiceMock.unlink).not.toHaveBeenCalled();
    });
  });

  describe("seller", () => {
    it("계정이 없으면 NotFoundException을 던진다", async () => {
      prismaMock.seller.findUnique.mockResolvedValue(null);

      await expect(service.withdraw(AUDIENCE.SELLER, "seller-1", "탈퇴 사유")).rejects.toThrow(
        NotFoundException,
      );
    });

    it("스토어의 진행 중인 주문이 있으면 탈퇴를 막는다", async () => {
      prismaMock.seller.findUnique.mockResolvedValue({
        id: "seller-1",
        withdrawnAt: null,
      } as any);
      prismaMock.order.count.mockResolvedValue(1);

      await expect(service.withdraw(AUDIENCE.SELLER, "seller-1", "탈퇴 사유")).rejects.toThrow(
        AUTH_ERROR_MESSAGES.WITHDRAW_BLOCKED_ACTIVE_ORDERS,
      );
      expect(prismaMock.seller.update).not.toHaveBeenCalled();
    });

    it("정상 탈퇴 시 익명화 데이터로 업데이트한다", async () => {
      prismaMock.seller.findUnique.mockResolvedValue({
        id: "seller-1",
        withdrawnAt: null,
      } as any);

      await service.withdraw(AUDIENCE.SELLER, "seller-1", "탈퇴 사유");

      expect(prismaMock.seller.update).toHaveBeenCalledWith({
        where: { id: "seller-1" },
        data: expect.objectContaining({ isActive: false, phone: "withdrawn_seller-1" }),
      });
      expect(prismaMock.store.deleteMany).not.toHaveBeenCalled();
    });

    it("직접 적은 주문(기획 I-42)과 그 사진을 지운다(내보낸 캘린더 주소는 스토어 정리에서 끊는다)", async () => {
      prismaMock.seller.findUnique.mockResolvedValue({ id: "seller-1", withdrawnAt: null } as any);

      await service.withdraw(AUDIENCE.SELLER, "seller-1", "탈퇴 사유");

      expect(manualOrderMock.deleteAllForSeller).toHaveBeenCalledWith("seller-1");
    });

    it("진행 중인 주문으로 탈퇴가 막히면 직접 적은 주문은 지우지 않는다", async () => {
      prismaMock.seller.findUnique.mockResolvedValue({ id: "seller-1", withdrawnAt: null } as any);
      prismaMock.order.count.mockResolvedValue(1);

      await expect(service.withdraw(AUDIENCE.SELLER, "seller-1", "탈퇴 사유")).rejects.toThrow();
      expect(manualOrderMock.deleteAllForSeller).not.toHaveBeenCalled();
    });

    it("판매자 앱 심사용 계정은 예시 주문이 진행 중이어도 탈퇴하고 심사용 가게를 지운다", async () => {
      prismaMock.seller.findUnique.mockResolvedValue({
        id: "review-seller",
        withdrawnAt: null,
        phone: SELLER_REVIEW_ACCOUNT_PHONE_MARKER,
      } as any);
      prismaMock.order.count.mockResolvedValue(6);

      await service.withdraw(AUDIENCE.SELLER, "review-seller", "심사 확인");

      expect(prismaMock.order.count).not.toHaveBeenCalled();
      expect(prismaMock.store.deleteMany).toHaveBeenCalledWith({
        where: { sellerId: "review-seller", businessNo: REVIEW_STORE_BUSINESS_NO },
      });
      // 가게를 지우면 직접 적은 주문 행이 같이 지워져 사진 파일이 남으므로 그 전에 지운다
      expect(manualOrderMock.deleteAllForSeller.mock.invocationCallOrder[0]).toBeLessThan(
        prismaMock.store.deleteMany.mock.invocationCallOrder[0],
      );
      expect(prismaMock.seller.update).toHaveBeenCalledWith({
        where: { id: "review-seller" },
        data: expect.objectContaining({ isActive: false, phone: "withdrawn_review-seller" }),
      });
    });
  });

  describe("admin", () => {
    it("계정이 없으면 NotFoundException을 던진다", async () => {
      prismaMock.admin.findUnique.mockResolvedValue(null);

      await expect(service.withdraw(AUDIENCE.ADMIN, "admin-1", "탈퇴 사유")).rejects.toThrow(
        NotFoundException,
      );
    });

    it("관리자는 익명화가 아니라 완전 삭제한다 (거래기록 보존 의무 대상 아님)", async () => {
      prismaMock.admin.findUnique.mockResolvedValue({ id: "admin-1" } as any);

      await service.withdraw(AUDIENCE.ADMIN, "admin-1", "탈퇴 사유");

      expect(prismaMock.admin.delete).toHaveBeenCalledWith({ where: { id: "admin-1" } });
    });
  });

  it("알 수 없는 audience는 NotFoundException을 던진다", async () => {
    await expect(service.withdraw("unknown" as any, "id-1", "탈퇴 사유")).rejects.toThrow(
      NotFoundException,
    );
  });
  describe("네이버 연결 끊기", () => {
    it("네이버로 가입한 손님은 탈퇴를 마친 뒤 저장해 둔 갱신 토큰으로 연결을 끊는다", async () => {
      prismaMock.consumer.findUnique.mockResolvedValue({
        id: "consumer-1",
        withdrawnAt: null,
        appleRefreshToken: null,
        kakaoId: null,
        naverId: "naver-1",
        naverRefreshToken: "enc-naver-refresh",
      } as any);
      prismaMock.seller.findFirst.mockResolvedValue(null);

      await service.withdraw(AUDIENCE.CONSUMER, "consumer-1", "탈퇴 사유");

      expect(authNaverOauthServiceMock.revoke).toHaveBeenCalledWith(
        AUDIENCE.CONSUMER,
        "enc-naver-refresh",
      );
      expect(authNaverOauthServiceMock.revoke.mock.invocationCallOrder[0]).toBeGreaterThan(
        prismaMock.consumer.update.mock.invocationCallOrder[0],
      );
      expect(authKakaoOauthServiceMock.unlink).not.toHaveBeenCalled();
    });

    it("네이버로 가입한 사장님도 끊는다", async () => {
      prismaMock.seller.findUnique.mockResolvedValue({
        id: "seller-1",
        withdrawnAt: null,
        phone: "01012345678",
        kakaoId: null,
        naverId: "naver-2",
        naverRefreshToken: "enc-seller-refresh",
      } as any);
      prismaMock.consumer.findFirst.mockResolvedValue(null);

      await service.withdraw(AUDIENCE.SELLER, "seller-1", "탈퇴 사유");

      expect(prismaMock.seller.update).toHaveBeenCalledWith({
        where: { id: "seller-1" },
        data: expect.objectContaining({ naverId: null, naverRefreshToken: null }),
      });
      expect(authNaverOauthServiceMock.revoke).toHaveBeenCalledWith(
        AUDIENCE.SELLER,
        "enc-seller-refresh",
      );
    });

    it("같은 네이버로 가입한 다른 역할 계정이 있으면 끊지 않는다(같은 네이버 앱)", async () => {
      prismaMock.consumer.findUnique.mockResolvedValue({
        id: "consumer-1",
        withdrawnAt: null,
        appleRefreshToken: null,
        naverId: "naver-1",
        naverRefreshToken: "enc-naver-refresh",
      } as any);
      prismaMock.seller.findFirst.mockResolvedValue({ id: "seller-9" } as any);

      await service.withdraw(AUDIENCE.CONSUMER, "consumer-1", "탈퇴 사유");

      expect(prismaMock.consumer.update).toHaveBeenCalled();
      expect(authNaverOauthServiceMock.revoke).not.toHaveBeenCalled();
    });

    it("네이버로 가입하지 않았으면 끊지 않는다", async () => {
      prismaMock.consumer.findUnique.mockResolvedValue({
        id: "consumer-1",
        withdrawnAt: null,
        appleRefreshToken: null,
        naverId: null,
        naverRefreshToken: null,
      } as any);

      await service.withdraw(AUDIENCE.CONSUMER, "consumer-1", "탈퇴 사유");

      expect(authNaverOauthServiceMock.revoke).not.toHaveBeenCalled();
    });
  });

  describe("애플 인가 해지(손님·사장님이 Services ID 하나를 같이 씀, 2026-11-26)", () => {
    it("애플로 가입한 사장님은 탈퇴를 마친 뒤 저장한 갱신 토큰으로 해지하고 애플 칸을 비운다", async () => {
      prismaMock.seller.findUnique.mockResolvedValue({
        id: "seller-1",
        withdrawnAt: null,
        appleId: "apple-1",
        appleRefreshToken: "enc-seller-apple",
      } as any);
      prismaMock.consumer.findFirst.mockResolvedValue(null);

      await service.withdraw(AUDIENCE.SELLER, "seller-1", "탈퇴 사유");

      expect(prismaMock.seller.update).toHaveBeenCalledWith({
        where: { id: "seller-1" },
        data: expect.objectContaining({ appleId: null, appleEmail: null, appleRefreshToken: null }),
      });
      expect(authAppleOauthServiceMock.revokeToken).toHaveBeenCalledWith("enc-seller-apple");
    });

    it("같은 애플로 가입한 손님 계정이 있으면 사장님이 탈퇴해도 해지하지 않는다", async () => {
      prismaMock.seller.findUnique.mockResolvedValue({
        id: "seller-1",
        withdrawnAt: null,
        appleId: "apple-1",
        appleRefreshToken: "enc-seller-apple",
      } as any);
      prismaMock.consumer.findFirst.mockResolvedValue({ id: "consumer-9" } as any);

      await service.withdraw(AUDIENCE.SELLER, "seller-1", "탈퇴 사유");

      expect(prismaMock.seller.update).toHaveBeenCalled();
      expect(authAppleOauthServiceMock.revokeToken).not.toHaveBeenCalled();
    });

    it("같은 애플로 가입한 사장님 계정이 있으면 손님이 탈퇴해도 해지하지 않는다", async () => {
      prismaMock.consumer.findUnique.mockResolvedValue({
        id: "consumer-1",
        withdrawnAt: null,
        appleId: "apple-1",
        appleRefreshToken: "enc-consumer-apple",
      } as any);
      prismaMock.seller.findFirst.mockResolvedValue({ id: "seller-9" } as any);

      await service.withdraw(AUDIENCE.CONSUMER, "consumer-1", "탈퇴 사유");

      expect(prismaMock.consumer.update).toHaveBeenCalled();
      expect(authAppleOauthServiceMock.revokeToken).not.toHaveBeenCalled();
    });

    it("다른 역할 계정이 없으면 손님 탈퇴 때 지금처럼 해지한다", async () => {
      prismaMock.consumer.findUnique.mockResolvedValue({
        id: "consumer-1",
        withdrawnAt: null,
        appleId: "apple-1",
        appleRefreshToken: "enc-consumer-apple",
      } as any);
      prismaMock.seller.findFirst.mockResolvedValue(null);

      await service.withdraw(AUDIENCE.CONSUMER, "consumer-1", "탈퇴 사유");

      expect(authAppleOauthServiceMock.revokeToken).toHaveBeenCalledWith("enc-consumer-apple");
    });
  });
});
