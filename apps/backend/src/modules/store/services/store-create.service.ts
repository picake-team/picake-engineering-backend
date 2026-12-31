import { pickContactVisibility } from "@apps/backend/modules/store/utils/store-contact-visibility.util";
import { OpsAlertService } from "@apps/backend/modules/ops-alert/ops-alert.service";
import { Injectable, BadRequestException } from "@nestjs/common";
import { BusinessService } from "@apps/backend/modules/business/business.service";
import { PrismaService } from "@apps/backend/infra/database/prisma.service";
import { CreateStoreRequestDto } from "@apps/backend/modules/store/dto/store-create.dto";
import { STORE_ERROR_MESSAGES } from "@apps/backend/modules/store/constants/store.constants";
import { BUSINESS_ERROR_MESSAGES } from "@apps/backend/modules/business/constants/business.contants";
import { Prisma } from "@apps/backend/infra/database/prisma/generated/client";
import { LoggerUtil } from "@apps/backend/common/utils/logger.util";
import { sanitizeRefundCancellationPolicyForDb } from "@apps/backend/modules/store/utils/store-refund-cancellation-policy.util";
import { removeDemoStores } from "@apps/backend/modules/store/utils/store-demo.util";
import { UploadService } from "@apps/backend/modules/upload/upload.service";
import { SentryUtil } from "@apps/backend/common/utils/sentry.util";
import { encryptBankAccountNumber } from "@apps/backend/common/utils/bank-account-encryption.util";

/**
 * 스토어 생성 서비스
 *
 * 3단계 스토어 생성 로직을 담당하는 서비스입니다.
 * 1단계, 2단계 API를 재검증하고 스토어를 생성합니다.
 */
@Injectable()
export class StoreCreateService {
  constructor(
    private readonly businessService: BusinessService,
    private readonly prisma: PrismaService,
    private readonly opsAlert: OpsAlertService,
    private readonly uploadService: UploadService,
  ) {}

  /**
   * 스토어 생성 (판매자용)
   * 1단계, 2단계 API를 다시 호출하여 검증하고 스토어를 생성합니다.
   */
  async createStoreForSeller(sellerId: string, createStoreDto: CreateStoreRequestDto) {
    // 1) 2단계(통신판매, 선택)를 보냈으면 1단계와 사업자등록번호가 일치하는지 검증
    // 하이픈 제거 후 비교
    const onlineTrading = createStoreDto.onlineTradingCompanyDetail;
    const businessNo1 = createStoreDto.businessValidation.b_no.replace(/[-\s]/g, "");
    const businessNo2 = onlineTrading?.brno.replace(/[-\s]/g, "") ?? businessNo1;
    if (businessNo1 !== businessNo2) {
      LoggerUtil.log(
        `스토어 생성 실패: 사업자등록번호 불일치 - sellerId: ${sellerId}, businessNo1: ${businessNo1}, businessNo2: ${businessNo2}`,
      );
      throw new BadRequestException(STORE_ERROR_MESSAGES.BUSINESS_REGISTRATION_NUMBER_MISMATCH);
    }

    // 사업자등록번호 정규화 (하이픈 제거)
    const normalizedBusinessNo = businessNo1;

    // 2) 1단계: 사업자등록번호 진위확인 (재검증, 상용에서만 국세청 조회 — 기획 P-40)
    // 응답 값은 저장하지 않음 - 필요시 외부 API 호출로 최신 상태 조회. 결과는 운영자 알림에만 싣는다
    const businessCheck = await this.businessService.verifyBusinessRegistration(
      createStoreDto.businessValidation,
    );

    // 3) 2단계(선택): 통신판매사업자 등록상세 조회 (재검증)
    // 동네 가게의 음식료 판매는 전자상거래법 제3조 ④로 통신판매업 신고 의무가 없어 받지 않을 수 있다(2026-11 법 검토)
    // 응답 값은 저장하지 않음 - 필요시 외부 API 호출로 최신 상태 조회
    if (onlineTrading) {
      await this.businessService.getOnlineTradingCompanyDetail(onlineTrading);
    }

    // DB에 스토어 저장 및 사용자 role 업데이트 - 트랜잭션으로 원자성 보장
    // 사업자등록번호는 정규화(하이픈 제거)하여 저장하여 일관성 유지
    try {
      const created = await this.prisma.$transaction(
        async (tx) => {
          // 같은 사업자등록번호로 동시에 들어온 요청(등록 버튼 두 번 누름 등)을 한 줄로 세운 뒤 다시 확인한다.
          // 통신판매업 신고번호를 받지 않으면(null) DB 유니크 제약이 중복을 막지 못해서 여기서 막는다
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${normalizedBusinessNo}))`;
          const existing = await tx.store.findFirst({
            where: { businessNo: normalizedBusinessNo, seller: { withdrawnAt: null } },
            select: { id: true },
          });
          if (existing) {
            throw new BadRequestException(
              BUSINESS_ERROR_MESSAGES.BUSINESS_REGISTRATION_NUMBER_ALREADY_EXISTS,
            );
          }

          const store = await tx.store.create({
            data: {
              sellerId,
              // 사업자 정보 (1단계 - 사용자 입력값만 저장, 사업자등록번호는 정규화하여 저장)
              businessNo: normalizedBusinessNo,
              representativeName: createStoreDto.businessValidation.p_nm,
              openingDate: createStoreDto.businessValidation.start_dt,
              businessName: createStoreDto.businessValidation.b_nm,
              businessSector: createStoreDto.businessValidation.b_sector,
              businessType: createStoreDto.businessValidation.b_type,

              // 통신판매사업자 정보 (2단계 - 사용자 입력값만 저장)
              permissionManagementNumber: onlineTrading?.prmmiMnno ?? null,
              // 응답 값(businessStatus, taxType, onlineTradingCompanyDetail 등)은 저장하지 않음
              // 필요시 외부 API를 호출하여 최신 상태 조회

              // 스토어 정보 (3단계)
              logoImageUrl: createStoreDto.logoImageUrl,
              name: createStoreDto.name,
              description: createStoreDto.description,
              phoneNumber: createStoreDto.phoneNumber.trim(),
              // 주소/위치 정보
              address: createStoreDto.address,
              roadAddress: createStoreDto.roadAddress,
              detailAddress: createStoreDto.detailAddress,
              zonecode: createStoreDto.zonecode,
              latitude: createStoreDto.latitude,
              longitude: createStoreDto.longitude,
              // 정산 계좌 정보
              bankAccountNumber: encryptBankAccountNumber(createStoreDto.bankAccountNumber.trim()),
              bankName: createStoreDto.bankName,
              accountHolderName: createStoreDto.accountHolderName.trim(),
              // 채널 정보
              kakaoChannelId: createStoreDto.kakaoChannelId?.trim(),
              instagramId: createStoreDto.instagramId?.trim(),
              // 손님에게 보이기(기획 I-01). 보내지 않으면 DB 기본값(켜짐)
              ...pickContactVisibility(createStoreDto),
              // 네이버 플레이스 연결 (판매자가 확인한 경우만)
              naverPlaceId: createStoreDto.naverPlaceId ?? null,
              naverPlaceConnectedAt: createStoreDto.naverPlaceId ? new Date() : null,
              refundCancellationPolicy: sanitizeRefundCancellationPolicyForDb(
                createStoreDto.refundCancellationPolicy,
              ),
            },
          });

          await tx.seller.update({
            where: { id: sellerId },
            data: {
              sellerVerificationStatus: "BUSINESS_VERIFIED",
            },
          });

          // 먼저 둘러보던 예시 스토어는 지운다. 사장님이 거기 올린 상품·직접 적은 주문·피드는 새 스토어로 옮긴다
          const removedDemo = await removeDemoStores(tx, sellerId, store.id);

          return {
            id: store.id,
            fromDemo: removedDemo.ids.length > 0,
            demoChatPhotoUrls: removedDemo.chatPhotoUrls,
          };
        },
        {
          maxWait: 5000, // 최대 대기 시간 (5초)
          timeout: 10000, // 타임아웃 (10초)
        },
      );

      // 새 스토어 등록을 운영자에게 바로 알린다(기획 I-56). 실패해도 등록은 그대로
      void this.opsAlert.notifyNewStore({
        id: created.id,
        name: createStoreDto.name,
        roadAddress: createStoreDto.roadAddress,
        address: createStoreDto.address,
        businessCheck,
        createdAt: new Date(),
        fromDemo: created.fromDemo,
      });
      // 예시 대화에 사장님이 보낸 사진 파일(커밋 뒤라 실패해도 등록은 그대로)
      if (created.demoChatPhotoUrls.length > 0) {
        void this.uploadService.deleteFilesByUrl(created.demoChatPhotoUrls).catch((error) => {
          SentryUtil.captureException(error, "warning", {
            module: "store",
            operation: "demo-chat-photo-delete",
          });
        });
      }
      return { id: created.id };
    } catch (error: unknown) {
      // 동시 요청 경합으로 DB unique 제약(P2002)에 걸리는 경우를 도메인 에러로 변환
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        LoggerUtil.log(
          `스토어 생성 실패: DB unique 제약 위반 - sellerId: ${sellerId}, error: ${error.message}`,
        );
        throw new BadRequestException(
          STORE_ERROR_MESSAGES.STORE_ALREADY_EXISTS_WITH_SAME_BUSINESS_INFO,
        );
      }
      LoggerUtil.log(
        `스토어 생성 실패: 트랜잭션 에러 - sellerId: ${sellerId}, error: ${error instanceof Error ? error.message : String(error)}`,
      );
      throw error;
    }
  }
}
