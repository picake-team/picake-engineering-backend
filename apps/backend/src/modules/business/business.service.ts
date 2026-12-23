import { Injectable, BadRequestException } from "@nestjs/common";
import {
  BusinessValidationRequestDto,
  OnlineTradingCompanyDetailRequestDto,
} from "@apps/backend/modules/business/dto/business-request.dto";
import {
  NtsApiService,
  type BusinessCheckResult,
} from "@apps/backend/modules/business/services/nts-api.service";
import { KftcApiService } from "@apps/backend/modules/business/services/kftc-api.service";
import { PrismaService } from "@apps/backend/infra/database/prisma.service";
import { BUSINESS_ERROR_MESSAGES } from "@apps/backend/modules/business/constants/business.contants";

/**
 * 사업 서비스
 *
 * 모든 사업 관련 기능을 통합하여 제공하는 메인 서비스입니다.
 * NtsApiService와 KftcApiService를 조합하여 사용합니다.
 */
@Injectable()
export class BusinessService {
  constructor(
    private readonly ntsApiService: NtsApiService,
    private readonly kftcApiService: KftcApiService,
    private readonly prisma: PrismaService,
  ) {}

  /**
   * 사업자등록번호 진위확인(중복 → 국세청). 결과는 스토어 등록 알림에 함께 보낸다
   */
  async verifyBusinessRegistration(
    validationDto: BusinessValidationRequestDto,
  ): Promise<BusinessCheckResult> {
    // 사업자등록번호 정규화 (하이픈 제거)
    const normalizedBusinessNo = validationDto.b_no.replace(/[-\s]/g, "");

    // 이미 등록된 사업자등록번호인지 확인(탈퇴한 사장님의 옛 스토어는 세지 않는다 — 다시 가입할 수 있다고 안내한다, P-43)
    const existingStore = await this.prisma.store.findFirst({
      where: { businessNo: normalizedBusinessNo, seller: { withdrawnAt: null } },
    });

    if (existingStore) {
      throw new BadRequestException(
        BUSINESS_ERROR_MESSAGES.BUSINESS_REGISTRATION_NUMBER_ALREADY_EXISTS,
      );
    }

    return this.ntsApiService.verifyBusinessRegistration(validationDto);
  }

  /**
   * 통신판매사업자 등록상세 조회
   */
  async getOnlineTradingCompanyDetail(detailDto: OnlineTradingCompanyDetailRequestDto) {
    // 이미 등록된 통신판매업번호인지 확인(탈퇴한 사장님은 빼고 — 위 사업자등록번호와 같게)
    const existingStore = await this.prisma.store.findFirst({
      where: {
        permissionManagementNumber: detailDto.prmmiMnno,
        seller: { withdrawnAt: null },
      },
    });

    if (existingStore) {
      throw new BadRequestException(
        BUSINESS_ERROR_MESSAGES.PERMISSION_MANAGEMENT_NUMBER_ALREADY_EXISTS,
      );
    }

    await this.kftcApiService.getOnlineTradingCompanyDetail(detailDto);
  }
}
