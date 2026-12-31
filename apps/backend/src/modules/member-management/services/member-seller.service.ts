import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { Prisma } from "@apps/backend/infra/database/prisma/generated/client";
import { PrismaService } from "@apps/backend/infra/database/prisma.service";
import { calculatePaginationMeta } from "@apps/backend/common/utils/pagination.util";
import { SAMPLE_SELLER_PHONE_MARKERS } from "@apps/backend/modules/auth/constants/auth.constants";
import {
  MEMBER_MANAGEMENT_ERROR_MESSAGES,
  MEMBER_SELLER_SELECT,
} from "@apps/backend/modules/member-management/constants/member-management.constants";
import { UpdateMemberActiveDto } from "@apps/backend/modules/member-management/dto/member-management-common.dto";
import {
  MemberSellerActiveResponseDto,
  MemberSellerListQueryDto,
  MemberSellerListResponseDto,
} from "@apps/backend/modules/member-management/dto/member-management-seller.dto";
import {
  buildMemberSearchWhere,
  buildMemberStatusWhere,
} from "@apps/backend/modules/member-management/utils/member-list-query.util";
import { SellerOpenOrdersResponseDto } from "@apps/backend/modules/order/dto/order-admin-action.dto";
import { OrderSellerSuspendService } from "@apps/backend/modules/order/services/order-seller-suspend.service";

/**
 * 판매자 계정 목록·상태 변경 서비스
 */
@Injectable()
export class MemberSellerService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly orderSellerSuspendService: OrderSellerSuspendService,
  ) {}

  /**
   * 판매자 목록 조회 (검색·상태·검증 상태 필터·페이지네이션, 최신 가입순)
   */
  async list(query: MemberSellerListQueryDto): Promise<MemberSellerListResponseDto> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const skip = (page - 1) * limit;

    const where: Prisma.SellerWhereInput = {
      ...buildMemberStatusWhere(query.status),
      ...buildMemberSearchWhere(query.search),
      ...(query.verificationStatus ? { sellerVerificationStatus: query.verificationStatus } : {}),
      ...(query.segmentKey
        ? { segmentMemberships: { some: { segment: { key: query.segmentKey } } } }
        : {}),
      ...(query.excludeSamples ? { NOT: { phone: { in: SAMPLE_SELLER_PHONE_MARKERS } } } : {}),
    };

    const [rows, totalItems] = await Promise.all([
      this.prisma.seller.findMany({
        where,
        select: MEMBER_SELLER_SELECT,
        orderBy: { createdAt: "desc" },
        skip,
        take: limit,
      }),
      this.prisma.seller.count({ where }),
    ]);

    return {
      data: rows.map(mapSellerRow),
      meta: calculatePaginationMeta(page, limit, totalItems),
    };
  }

  /** 정지하기 전에 보여 줄 진행 중 예약 수 */
  async countOpenOrders(sellerId: string): Promise<SellerOpenOrdersResponseDto> {
    const seller = await this.prisma.seller.findUnique({
      where: { id: sellerId },
      select: { id: true },
    });
    if (!seller) {
      throw new NotFoundException(MEMBER_MANAGEMENT_ERROR_MESSAGES.SELLER_NOT_FOUND);
    }
    return this.orderSellerSuspendService.countOpenOrders(sellerId);
  }

  /**
   * 판매자 계정 활성/비활성 변경 (탈퇴 회원은 변경 불가).
   * 정지하면 입금 전 예약을 취소하고 손님에게 알린다 — 새 예약은 정지한 순간부터 받지 않으므로 정지를 먼저 한다.
   */
  async updateActive(
    sellerId: string,
    dto: UpdateMemberActiveDto,
  ): Promise<MemberSellerActiveResponseDto> {
    const seller = await this.prisma.seller.findUnique({
      where: { id: sellerId },
      select: { id: true, withdrawnAt: true },
    });

    if (!seller) {
      throw new NotFoundException(MEMBER_MANAGEMENT_ERROR_MESSAGES.SELLER_NOT_FOUND);
    }
    if (seller.withdrawnAt) {
      throw new BadRequestException(MEMBER_MANAGEMENT_ERROR_MESSAGES.MEMBER_WITHDRAWN);
    }

    const updated = await this.prisma.seller.update({
      where: { id: sellerId },
      data: { isActive: dto.isActive },
      select: MEMBER_SELLER_SELECT,
    });
    const canceledOrderCount = dto.isActive
      ? 0
      : await this.orderSellerSuspendService.cancelUnpaidOrders(sellerId);

    return { ...mapSellerRow(updated), canceledOrderCount };
  }
}

/** MEMBER_SELLER_SELECT 원본 형태(segmentMemberships)를 응답 DTO 형태(segments)로 변환 */
function mapSellerRow<
  T extends { segmentMemberships: { segment: { key: string; label: string } }[] },
>(row: T): Omit<T, "segmentMemberships"> & { segments: { key: string; label: string }[] } {
  const { segmentMemberships, ...rest } = row;
  return { ...rest, segments: segmentMemberships.map((m) => m.segment) };
}
