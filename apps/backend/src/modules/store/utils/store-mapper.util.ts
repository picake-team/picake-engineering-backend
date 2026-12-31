import { customerVisibleContacts } from "@apps/backend/modules/store/utils/store-contact-visibility.util";
import { Store } from "@apps/backend/infra/database/prisma/generated/client";
import { PrismaService } from "@apps/backend/infra/database/prisma.service";
import { StoreResponseDto } from "@apps/backend/modules/store/dto/store-detail.dto";
import { Prisma } from "@apps/backend/infra/database/prisma/generated/client";
import { LoggerUtil } from "@apps/backend/common/utils/logger.util";
import { EnableStatus } from "@apps/backend/modules/product/constants/product.constants";
import {
  businessCalendarStateFromStoreRow,
  toStoreBusinessCalendarApiShape,
} from "@apps/backend/modules/store/utils/store-business-calendar.util";
import { refundCancellationPolicyFromDb } from "@apps/backend/modules/store/utils/store-refund-cancellation-policy.util";
import { isDemoStoreBusinessNo } from "@apps/backend/modules/store/constants/store.constants";
import { decryptBankAccountNumber } from "@apps/backend/common/utils/bank-account-encryption.util";

/**
 * 스토어 매핑 유틸리티
 * Prisma Store 엔티티를 응답 DTO로 변환하는 공통 로직을 제공합니다.
 */
export class StoreMapperUtil {
  private static readonly context = StoreMapperUtil.name;
  /**
   * Product ID, StoreId, images, salePrice, visibilityStatus, salesStatus select 필드
   * 상품 ID, 스토어 ID, 대표이미지(images[0]), 최소금액 계산용
   */
  static readonly PRODUCT_ID_WITH_STORE_ID_SELECT = {
    id: true,
    storeId: true,
    images: true,
    salePrice: true,
    visibilityStatus: true,
    salesStatus: true,
  } as const satisfies Prisma.ProductSelect;

  /**
   * Review rating과 productId select 필드
   * 후기 rating과 productId를 함께 조회할 때 사용
   */
  static readonly REVIEW_RATING_WITH_PRODUCT_ID_SELECT = {
    productId: true,
    rating: true,
  } as const satisfies Prisma.ProductReviewSelect;

  /**
   * Prisma Store 엔티티를 StoreResponseDto로 변환
   * 단일 스토어 또는 여러 스토어를 처리합니다. N+1 쿼리 문제를 방지하기 위해 배치로 처리합니다.
   * @param stores - Prisma Store 엔티티 또는 배열
   * @param prisma - PrismaService 인스턴스 (후기 통계 계산용)
   * @param options.includeSettlementAccount - 정산 계좌(은행·계좌번호·예금주)를 넣을지. 사장님 본인 화면만 true.
   *   손님용 가게 정보에는 넣지 않는다 — 로그인 없이 누구나 부를 수 있고, 입금 안내는 주문의 계좌를 쓴다(기획 I-40·P-07)
   * @returns StoreResponseDto 또는 배열
   */
  static async mapToStoreResponse(
    stores: Store | Store[],
    prisma: PrismaService,
    options: { includeSettlementAccount?: boolean; sellerView?: boolean } = {},
  ): Promise<StoreResponseDto | StoreResponseDto[]> {
    const storesArray = Array.isArray(stores) ? stores : [stores];
    const isSingle = !Array.isArray(stores);

    if (storesArray.length === 0) {
      if (isSingle) {
        LoggerUtil.log("스토어 매핑 실패: 단일 스토어 매핑 대상이 비어 있습니다.");
        throw new Error("단일 스토어 매핑 대상이 비어 있습니다.");
      }
      return [];
    }

    const storeIds = storesArray.map((store) => store.id);

    // 모든 스토어의 상품들을 한 번에 조회
    const allProducts = await prisma.product.findMany({
      where: {
        storeId: {
          in: storeIds,
        },
      },
      select: StoreMapperUtil.PRODUCT_ID_WITH_STORE_ID_SELECT,
    });

    // 스토어별 상품 ID 그룹화 + 상품별 대표이미지(images[0]) + 스토어별 최소금액
    const productsByStoreId = new Map<string, string[]>();
    const productRepresentativeImage = new Map<string, string>();
    const storeSaleablePrices = new Map<string, number[]>();
    for (const product of allProducts) {
      if (!productsByStoreId.has(product.storeId)) {
        productsByStoreId.set(product.storeId, []);
      }
      productsByStoreId.get(product.storeId)!.push(product.id);
      const firstImage = product.images?.[0];
      // 가게 카드 사진 줄은 손님에게 보이는 상품만(숨긴 상품 — 운영자가 대신 넣고 사장님이 아직 안 본 것, 주문이 있어
      // 지우지 못해 숨긴 것 — 사진이 가게 카드·공유 그림에 나가던 것, 12-22 검토). 손님 상품 목록과 같은 조건
      if (firstImage && product.visibilityStatus === EnableStatus.ENABLE) {
        productRepresentativeImage.set(product.id, firstImage);
      }
      if (
        product.visibilityStatus === EnableStatus.ENABLE &&
        product.salesStatus === EnableStatus.ENABLE
      ) {
        if (!storeSaleablePrices.has(product.storeId)) {
          storeSaleablePrices.set(product.storeId, []);
        }
        storeSaleablePrices.get(product.storeId)!.push(product.salePrice);
      }
    }

    // 모든 상품 ID 수집
    const allProductIds = allProducts.map((product) => product.id);

    // 모든 후기를 한 번에 조회
    const allReviews = await prisma.productReview.findMany({
      where: {
        productId: {
          in: allProductIds,
        },
        deletedAt: null,
      },
      select: StoreMapperUtil.REVIEW_RATING_WITH_PRODUCT_ID_SELECT,
    });

    // 상품별 후기 그룹화
    const reviewsByProductId = new Map<string, Array<{ rating: number }>>();
    for (const review of allReviews) {
      if (!reviewsByProductId.has(review.productId)) {
        reviewsByProductId.set(review.productId, []);
      }
      reviewsByProductId.get(review.productId)!.push({ rating: review.rating });
    }

    // 스토어별 후기 통계 계산 + 상품 대표이미지 배열
    const results = storesArray.map((store) => {
      const productIds = productsByStoreId.get(store.id) || [];
      const reviews: Array<{ rating: number }> = [];

      // 해당 스토어의 모든 상품에 대한 후기 수집
      for (const productId of productIds) {
        const productReviews = reviewsByProductId.get(productId) || [];
        reviews.push(...productReviews);
      }

      const totalReviewCount = reviews.length;
      let averageRating = 0;

      if (totalReviewCount > 0) {
        const totalRating = reviews.reduce((sum, review) => sum + review.rating, 0);
        averageRating = Math.round((totalRating / totalReviewCount) * 10) / 10; // 소수점 첫째자리까지
      }

      const productRepresentativeImages = productIds.flatMap((id) => {
        const imageUrl = productRepresentativeImage.get(id);
        return imageUrl ? [{ productId: id, imageUrl }] : [];
      });

      const saleablePrices = storeSaleablePrices.get(store.id) ?? [];
      const minProductPrice = saleablePrices.length > 0 ? Math.min(...saleablePrices) : null;

      const businessCalendar = toStoreBusinessCalendarApiShape(
        businessCalendarStateFromStoreRow(store),
      );

      const refundCancellationPolicy = refundCancellationPolicyFromDb(
        store.refundCancellationPolicy,
      );

      const contacts = customerVisibleContacts(store);

      return {
        id: store.id,
        // 사장님 id는 사장님 본인 화면만(손님 화면은 쓰지 않음, 12-22 검토)
        ...(options.sellerView ? { userId: store.sellerId } : {}),
        isDemo: isDemoStoreBusinessNo(store.businessNo),
        // 사업자 정보 원본(사업자등록번호·대표자·개업일·업태·종목 등)은 사장님 본인 화면만. 손님 화면은 쓰지 않고
        // 판매자 개인정보 처리방침 제4조(구매자에게 제공하는 항목)에도 없다(개인정보 최소 제공, hq 법무 LG-01 2026-12-21)
        ...(options.sellerView
          ? {
              businessNo: store.businessNo,
              representativeName: store.representativeName,
              openingDate: store.openingDate,
              businessName: store.businessName,
              businessSector: store.businessSector,
              businessType: store.businessType,
              permissionManagementNumber: store.permissionManagementNumber,
            }
          : {}),
        // 기본 정보
        logoImageUrl: store.logoImageUrl ?? undefined,
        name: store.name,
        description: store.description ?? undefined,
        // 손님 화면에는 사장님이 "손님에게 보이기"를 끈 연락처를 보내지 않는다(기획 I-01). 사장님 본인 화면은 그대로
        phoneNumber: (options.sellerView ? store.phoneNumber : contacts.phoneNumber) ?? undefined,

        // 픽업장소
        address: store.address ?? "",
        roadAddress: store.roadAddress ?? "",
        // 상세 주소(동·호수)는 사장님 본인 화면만. 손님은 예약한 뒤 주문 화면에서 본다(주문 응답, 12-22 검토)
        ...(options.sellerView ? { detailAddress: store.detailAddress ?? "" } : {}),
        zonecode: store.zonecode ?? "",
        latitude: store.latitude ?? 0,
        longitude: store.longitude ?? 0,
        // 정산 계좌 정보(사장님 본인 화면만)
        ...(options.includeSettlementAccount
          ? {
              bankAccountNumber: decryptBankAccountNumber(store.bankAccountNumber) ?? undefined,
              bankName: store.bankName ?? undefined,
              accountHolderName: store.accountHolderName ?? undefined,
            }
          : {}),
        // 채널 정보
        kakaoChannelId:
          (options.sellerView ? store.kakaoChannelId : contacts.kakaoChannelId) ?? undefined,
        instagramId: (options.sellerView ? store.instagramId : contacts.instagramId) ?? undefined,
        chatInquiryVisible: store.chatInquiryVisible,
        kakaoChannelVisible: store.kakaoChannelVisible,
        instagramVisible: store.instagramVisible,
        phoneVisible: store.phoneVisible,
        // 기타
        likeCount: store.likeCount,
        averageRating,
        totalReviewCount,
        productRepresentativeImages,
        minProductPrice,
        businessCalendar,
        refundCancellationPolicy,
        createdAt: store.createdAt,
        updatedAt: store.updatedAt,
      };
    });

    return isSingle ? results[0] : results;
  }
}
