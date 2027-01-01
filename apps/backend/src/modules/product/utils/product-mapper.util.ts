import { ProductResponseDto } from "@apps/backend/modules/product/dto/product-detail.dto";
import { Prisma } from "@apps/backend/infra/database/prisma/generated/client";
import { refundCancellationPolicyFromDb } from "@apps/backend/modules/store/utils/store-refund-cancellation-policy.util";
import { EnableStatus } from "@apps/backend/modules/product/constants/product.constants";
import {
  parseCustomOptions,
  toVisibleCustomOptions,
} from "@apps/backend/modules/product/utils/product-custom-option.util";
import { productHasExtraPrice } from "@apps/backend/modules/product/utils/product-order-method.util";

/**
 * 상품 매핑 유틸리티
 * 상품 응답 DTO 변환 시 공통 로직을 제공합니다.
 */

/** 상품 응답에 실을 스토어 기본·픽업 위치·환불 규정 select (목록·상세·최근 본 상품 공통) */
const PRODUCT_RESPONSE_STORE_SELECT = {
  name: true,
  logoImageUrl: true,
  address: true,
  roadAddress: true,
  detailAddress: true,
  zonecode: true,
  latitude: true,
  longitude: true,
  refundCancellationPolicy: true,
  productGuide: true,
} as const satisfies Prisma.StoreSelect;

/**
 * Store만 include된 Product 타입
 * store만 있는 경우 사용
 */
type ProductWithStore = Prisma.ProductGetPayload<{
  include: {
    store: { select: typeof PRODUCT_RESPONSE_STORE_SELECT };
  };
}>;

/**
 * Prisma ProductGetPayload를 기반으로 한 Product 타입
 * reviews와 store가 include된 경우 사용
 */
export type ProductWithReviewsAndStore = Prisma.ProductGetPayload<{
  include: {
    reviews: {
      where: { deletedAt: null };
      select: {
        rating: true;
      };
    };
    store: { select: typeof PRODUCT_RESPONSE_STORE_SELECT };
  };
}>;

/**
 * 상품 매핑 유틸리티 클래스
 */
export class ProductMapperUtil {
  /**
   * Store 기본 정보 및 위치 정보 select 필드
   * 상품 조회 시 store의 이름, 이미지, 위치 정보를 가져오기 위한 공통 select 필드
   */
  static readonly STORE_INFO_SELECT = PRODUCT_RESPONSE_STORE_SELECT;

  /**
   * Store 기본 정보, 위치 정보 및 userId select 필드
   * 권한 확인이 필요한 경우 사용
   */
  static readonly STORE_INFO_WITH_USER_ID_SELECT = {
    ...PRODUCT_RESPONSE_STORE_SELECT,
    sellerId: true,
  } as const satisfies Prisma.StoreSelect;

  /**
   * Reviews rating만 select하는 필드
   * include 내부에서 사용
   */
  static readonly REVIEWS_RATING_SELECT_ONLY = {
    rating: true,
  } as const satisfies Prisma.ProductReviewSelect;

  /** 상품 평균 별점·개수 집계용 후기 include (소프트 삭제 제외) */
  static readonly REVIEWS_INCLUDE_FOR_STATS = {
    where: { deletedAt: null },
    select: ProductMapperUtil.REVIEWS_RATING_SELECT_ONLY,
  } as const;

  /**
   * Prisma Product 엔티티를 ProductResponseDto로 변환
   * @param product - Prisma Product 엔티티 (store 포함 가능, reviews 포함 가능)
   * @param isLiked - 좋아요 여부 (옵셔널, 로그인한 사용자의 경우에만 제공)
   * @returns ProductResponseDto 객체
   */
  static mapToProductResponse(
    product: ProductWithStore | ProductWithReviewsAndStore,
    isLiked?: boolean | null,
    options: ProductResponseOptionScope = "full",
    audience: "seller" | "consumer" = "consumer",
  ): ProductResponseDto {
    // 운영자 id는 어느 응답에도 내보내지 않는다. 판매자 응답에만 "운영자 입력" 표시(기획 I-41)
    const { store, createdByAdminId, ...productData } = product;
    const optionFields = ProductMapperUtil.mapOptionFields(product, options);

    // 후기 통계 계산
    let averageRating = 0;
    let totalReviewCount = 0;

    if ("reviews" in productData) {
      const reviews = (productData as ProductWithReviewsAndStore).reviews;
      totalReviewCount = reviews.length;

      if (totalReviewCount > 0) {
        const totalRating = reviews.reduce((sum, review) => sum + review.rating, 0);
        averageRating = Math.round((totalRating / totalReviewCount) * 10) / 10; // 소수점 첫째자리까지
      }
    }

    // reviews가 있는 경우 제거
    const rest =
      "reviews" in productData
        ? (() => {
            // eslint-disable-next-line @typescript-eslint/no-unused-vars
            const { reviews: _reviews, ...restData } = productData as ProductWithReviewsAndStore;
            return restData;
          })()
        : productData;

    return {
      ...rest,
      ...optionFields,
      // 숨긴 옵션을 빼기 전 원본으로 센다(숨긴 것은 productHasExtraPrice가 빼고 셈). 목록은 옵션을 비워 보내도 같은 값
      hasExtraPrice: productHasExtraPrice(product.cakeSizeOptions, product.customOptions),
      averageRating,
      totalReviewCount,
      isLiked: isLiked !== undefined ? isLiked : null,
      ...(audience === "seller" ? { enteredByOperator: createdByAdminId != null } : {}),
      storeName: store.name,
      storeLogoImageUrl: store?.logoImageUrl || undefined,
      storeRefundCancellationPolicy: refundCancellationPolicyFromDb(store.refundCancellationPolicy),
      // 모든 상품에 같은 안내는 상세에서만 쓴다(목록은 상품마다 같은 글이 되풀이돼 뺀다)
      ...(options === "list" ? {} : { storeProductGuide: store.productGuide }),
      // 픽업장소
      pickupAddress: store.address ?? "",
      pickupRoadAddress: store.roadAddress ?? "",
      // 상세 주소(동·호수)는 판매자 응답만. 손님은 예약한 뒤 주문 화면에서 본다(주문 응답, 12-22 검토)
      ...(audience === "seller" ? { pickupDetailAddress: store.detailAddress ?? "" } : {}),
      pickupZonecode: store.zonecode ?? "",
      pickupLatitude: store.latitude ?? 0,
      pickupLongitude: store.longitude ?? 0,
    } as ProductResponseDto;
  }

  /**
   * 응답 범위별 옵션 필드
   * - full: 판매자용. 숨김 옵션까지 그대로 (수정 폼에서 숨김 항목이 사라지면 저장 시 삭제되므로)
   * - consumerDetail: 구매자 상세. 숨김 사이즈·맛·추가 옵션·옵션값 제거
   * - list: 목록·카드. 추가 옵션은 쓰지 않으므로 응답 크기를 줄이려고 비움
   */
  private static mapOptionFields(
    product: ProductWithStore | ProductWithReviewsAndStore,
    scope: ProductResponseOptionScope,
  ) {
    if (scope === "consumerDetail") {
      const visibleOnly = (options: unknown) =>
        Array.isArray(options)
          ? options.filter(
              (option) =>
                option &&
                typeof option === "object" &&
                (option as { visible?: unknown }).visible === EnableStatus.ENABLE,
            )
          : options;
      return {
        cakeSizeOptions: visibleOnly(product.cakeSizeOptions),
        customOptions: toVisibleCustomOptions(product.customOptions),
      };
    }
    if (scope === "list") {
      return { customOptions: [] };
    }
    return { customOptions: parseCustomOptions(product.customOptions) };
  }
}

/** mapToProductResponse의 옵션 응답 범위 */
export type ProductResponseOptionScope = "full" | "consumerDetail" | "list";
