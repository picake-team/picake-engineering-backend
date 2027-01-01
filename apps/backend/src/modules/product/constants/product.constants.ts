/**
 * 상품 관련 에러 메시지
 */
export const PRODUCT_ERROR_MESSAGES = {
  NOT_FOUND: "상품을 찾을 수 없어요.",
  FORBIDDEN: "해당 상품을 삭제할 권한이 없어요.",
  STORE_NOT_FOUND: "스토어를 찾을 수 없어요.",
  STORE_NOT_OWNED: "해당 스토어에 대한 권한이 없어요.",
  PRODUCT_INACTIVE: "판매중지된 상품이에요.",
  PRODUCT_OUT_OF_STOCK: "품절된 상품이에요.",
  PRODUCT_NOT_AVAILABLE: "구매할 수 없는 상품이에요.",
  PRODUCT_PRICE_INVALID: "정가와 판매가는 0보다 큰 숫자여야 합니다.",
  SALE_PRICE_EXCEEDS_ORIGINAL_PRICE: "판매가는 정가보다 클 수 없어요.",
  REVIEW_NOT_FOUND: "후기를 찾을 수 없어요.",
  /** 거리순 정렬 시 클라이언트 기준 위도·경도 미전달 */
  DISTANCE_SORT_REQUIRES_COORDINATES:
    "거리순 정렬에는 latitude와 longitude 쿼리 파라미터가 필요합니다.",
  SIZE_OPTION_REQUIRED: "노출 중인 사이즈 옵션이 1개 이상 필요합니다.",
  TIER_SIZE_ONLY: "2단은 미니·1호·2호·3호로만 쌓을 수 있어요.",
  TIER_TOP_TOO_BIG: "2단은 위 케이크가 아래 케이크보다 클 수 없어요.",
  /** AI 초안의 "[판매자 확인 필요]" 표시가 상세설명에 남음(기획 P-62 "남아 있으면 저장되지 않는다", 화면과 같은 기준) */
  SELLER_CHECK_LEFT:
    "상세설명에 [판매자 확인 필요] 표시가 남아 있어요. 내용을 확인해 고친 뒤 저장해 주세요.",
  CUSTOM_OPTION_INVALID: "추가 옵션 설정이 올바르지 않아요.",
  /** 상품을 지우면 주문도 함께 지워지므로(orders.product_id ON DELETE CASCADE) 주문이 있으면 막는다 */
  HAS_ORDERS: "주문이 있는 상품은 지울 수 없어요. 판매중지로 바꾸거나 숨겨 주세요.",
  /** 견적 받기는 커스텀 케이크만(기본 케이크는 정해진 디자인이라 예약만, 기획 I-01 2026-11-19) */
  QUOTE_NEEDS_CUSTOM_CAKE: "견적 받기는 커스텀 케이크만 고를 수 있어요.",
} as const;

/**
 * 추가 옵션(커스텀 옵션) 형식
 * - SINGLE_SELECT: 선택형 (목록에서 1개)
 * - MULTI_SELECT: 다중선택형 (체크박스 여러 개)
 * - TEXT: 직접입력형 (글자 입력)
 * - IMAGE: 사진첨부형 (사진 업로드)
 */
export enum CustomOptionType {
  SINGLE_SELECT = "SINGLE_SELECT",
  MULTI_SELECT = "MULTI_SELECT",
  TEXT = "TEXT",
  IMAGE = "IMAGE",
}

/** 추가 옵션 설정 상한 (판매자 화면 검증과 동일하게 유지) */
export const CUSTOM_OPTION_LIMITS = {
  MAX_OPTIONS: 10,
  MAX_CHOICES: 20,
  MAX_NAME_LENGTH: 20,
  MAX_CHOICE_LABEL_LENGTH: 30,
  MAX_CHOICE_PRICE: 1_000_000,
  /** 옵션값 하나에 담는 사이즈별 추가금 수(사이즈는 보통 5개, 2단을 섞어도 이만큼이면 넉넉) */
  MAX_SIZE_PRICES: 30,
  MAX_TEXT_LENGTH: 100,
  MAX_PLACEHOLDER_LENGTH: 50,
  MAX_IMAGE_COUNT: 3,
  MAX_IMAGE_OPTIONS: 1,
} as const;

/** 사이즈와 겹쳐 구매자가 헷갈리는 추가 옵션명 (사이즈는 고정 옵션에서 설정). 맛은 추가 옵션 "맛"으로 받는다 */
export const RESERVED_CUSTOM_OPTION_NAMES = ["사이즈"] as const;

/**
 * 상품 관련 성공 메시지 상수
 */
export const PRODUCT_SUCCESS_MESSAGES = {
  PRODUCT_CREATED: "상품이 성공적으로 등록됐어요.",
  PRODUCT_UPDATED: "상품이 성공적으로 수정됐어요.",
  PRODUCT_DELETED: "상품이 성공적으로 삭제됐어요.",
  LIKE_ADDED: "상품에 좋아요를 추가했어요.",
  LIKE_REMOVED: "상품 좋아요를 취소했어요.",
} as const;

/**
 * 정렬 enum
 */
export enum SortBy {
  LATEST = "latest", // 최신순(생성일 내림차순)
  PRICE_ASC = "price_asc", // 가격 오름차순
  PRICE_DESC = "price_desc", // 가격 내림차순
  POPULAR = "popular", // 인기순(좋아요 수 내림차순)
  REVIEW_COUNT = "review_count", // 후기 많은 순(후기 수 내림차순)
  RATING_AVG = "rating_avg", // 별점 높은 순(평균 별점 내림차순)
  DISTANCE = "distance", // 거리순(스토어 픽업 좌표 기준, 클라이언트 위도·경도 필요)
}

/**
 * 사용/미사용 enum
 */
export enum EnableStatus {
  ENABLE = "ENABLE", // 사용
  DISABLE = "DISABLE", // 미사용
}

export enum ProductType {
  BASIC_CAKE = "BASIC_CAKE", // 기본 케이크
  CUSTOM_CAKE = "CUSTOM_CAKE", // 커스텀 케이크
}

/**
 * 주문 받는 방법(기획 I-01 2026-11-19). 커스텀 케이크만 견적을 고를 수 있다.
 * - RESERVATION: 판매가로 바로 예약(지금까지의 모든 상품)
 * - QUOTE: 예약신청 대신 "이 디자인으로 견적 받기" — 이 가게에만 견적 요청이 간다
 */
export enum ProductOrderMethod {
  RESERVATION = "RESERVATION",
  QUOTE = "QUOTE",
}

/**
 * 상품 카테고리(2026-11-15 다시 나눔: 질문 하나에 묶음 하나).
 * 상황(무슨 날·누구에게) / 디자인(어떻게 꾸몄나, 하트·2단 같은 모양 포함) / 서비스. 묶음 안은 "또는", 묶음끼리는 "그리고"로 거른다
 * (묶음은 utils/product-category.util.ts의 PRODUCT_CATEGORY_GROUPS). 크기(도시락·미니·1~3호)는 사이즈로 따로 고른다.
 * 옛 값(연인·친구·가족·기념일)은 LEGACY_PRODUCT_CATEGORY_MAP으로 새 값으로 받는다.
 */
export enum ProductCategoryType {
  // 상황
  BIRTHDAY = "BIRTHDAY", // 생일
  COUPLE = "COUPLE", // 연인·기념일
  THANKS = "THANKS", // 부모님·감사
  BABY = "BABY", // 백일·돌
  CONGRATS = "CONGRATS", // 축하(합격·승진·전역 등)
  WEDDING = "WEDDING", // 결혼·프로포즈
  SEASON = "SEASON", // 시즌(크리스마스 등)
  // 디자인
  LETTERING = "LETTERING", // 레터링(10-27~11-15에는 "커스텀" 표시였음)
  DRAWING = "DRAWING", // 드로잉
  PHOTO = "PHOTO", // 사진
  CHARACTER = "CHARACTER", // 캐릭터
  FLOWER = "FLOWER", // 꽃(크림으로 짠 꽃)
  NUMBER = "NUMBER", // 숫자(100일·1주년 숫자 케이크, 2026-11-29)
  FRESH_FLOWER = "FRESH_FLOWER", // 생화(진짜 꽃으로 꾸밈, 2026-11-29)
  RIBBON = "RIBBON", // 리본
  FRUIT = "FRUIT", // 과일
  HEART = "HEART", // 하트
  TWO_TIER = "TWO_TIER", // 2단
  SIMPLE = "SIMPLE", // 심플
  // 서비스
  SAME_DAY_PICKUP = "SAME_DAY_PICKUP", // 당일픽업
}

/**
 * 케이크 사이즈 표시명 enum
 */
export enum CakeSizeDisplayName {
  DOSIRAK = "도시락",
  MINI = "미니",
  SIZE_1 = "1호",
  SIZE_2 = "2호",
  SIZE_3 = "3호",
}

/** 2단으로 쌓을 수 있는 사이즈, 작은 것부터(위 케이크는 아래 케이크와 같거나 작아야 한다). 웹 TIER_CAKE_SIZES와 같게 */
export const TIER_CAKE_SIZES: readonly CakeSizeDisplayName[] = [
  CakeSizeDisplayName.MINI,
  CakeSizeDisplayName.SIZE_1,
  CakeSizeDisplayName.SIZE_2,
  CakeSizeDisplayName.SIZE_3,
];

/** 사이즈 하나를 몇 명이 먹는지 적는 칸의 가장 큰 수 */
export const CAKE_SIZE_MAX_PEOPLE = 999;

/**
 * Swagger 예시 데이터
 * 실제 API 응답과 일치하는 예시 데이터를 제공합니다.
 */
export const SWAGGER_EXAMPLES = {
  PRODUCT_DATA: {
    id: "prod_123456789",
    // 상품 정보
    name: "초콜릿 케이크",
    originalPrice: 50000,
    salePrice: 45000,
    likeCount: 25,
    createdAt: new Date("2024-01-01T00:00:00.000Z"),
    updatedAt: new Date("2024-01-01T00:00:00.000Z"),
    cakeSizeOptions: [
      {
        id: "size_abcd1234",
        visible: EnableStatus.ENABLE,
        displayName: CakeSizeDisplayName.DOSIRAK,
        lengthCm: 8,
        price: 25000,
        description: "1인용",
      },
      {
        id: "size_efgh5678",
        visible: EnableStatus.ENABLE,
        displayName: CakeSizeDisplayName.MINI,
        lengthCm: 10,
        price: 30000,
        description: "1~2인용",
      },
      {
        id: "size_ijkl9012",
        visible: EnableStatus.ENABLE,
        displayName: CakeSizeDisplayName.SIZE_1,
        lengthCm: 15,
        price: 35000,
        description: "2~3인용",
      },
    ],
    customOptions: [
      {
        id: "opt_flavor",
        type: CustomOptionType.SINGLE_SELECT,
        name: "맛",
        required: true,
        visible: EnableStatus.ENABLE,
        choices: [
          { id: "choice_choco01", label: "초콜릿", price: 0, visible: EnableStatus.ENABLE },
          { id: "choice_vanil01", label: "바닐라", price: 2000, visible: EnableStatus.ENABLE },
        ],
      },
      {
        id: "opt_lettering",
        type: CustomOptionType.TEXT,
        name: "레터링 문구",
        required: true,
        visible: EnableStatus.ENABLE,
        maxLength: 20,
        placeholder: "케이크에 들어갈 문구를 적어주세요.",
      },
      {
        id: "opt_candle01",
        type: CustomOptionType.SINGLE_SELECT,
        name: "초 추가",
        required: false,
        visible: EnableStatus.ENABLE,
        choices: [
          { id: "choice_candle_none", label: "없음", price: 0, visible: EnableStatus.ENABLE },
          { id: "choice_candle_big", label: "큰초", price: 1000, visible: EnableStatus.ENABLE },
        ],
      },
    ],
    optionsVersion: 3,
    letteringVisible: EnableStatus.ENABLE,
    letteringMaxLength: 20,
    imageUploadEnabled: EnableStatus.ENABLE,
    productType: "CUSTOM_CAKE",
    productCategoryTypes: ["BIRTHDAY", "SIMPLE"],
    searchTags: ["생일케이크", "초콜릿", "당일배송"],
    // 상세 정보
    detailDescription: "<p>고급 초콜릿으로 만든 프리미엄 케이크입니다.</p>",
    // 고시정보 (식품 판매 시 법적 필수 항목)
    productNumber: "CAKE-001",
    productNoticeFoodType: "케이크류",
    productNoticeProducer: "Picake",
    productNoticeOrigin: "국내산",
    productNoticeAddress: "서울시 강남구 테헤란로 123",
    productNoticeManufactureDate: "2024-01-01",
    productNoticeExpirationDate: "제조일로부터 3일",
    productNoticePackageCapacity: "500g",
    productNoticePackageQuantity: "1개",
    productNoticeIngredients: "초콜릿, 밀가루, 설탕, 우유, 계란",
    productNoticeCalories: "칼로리: 350kcal, 탄수화물: 45g, 단백질: 5g, 지방: 15g",
    productNoticeSafetyNotice: "알레르기 주의: 우유, 계란, 밀 함유",
    productNoticeGmoNotice: "해당사항 없음",
    productNoticeImportNotice: "해당사항 없음",
    productNoticeCustomerService: "1588-1234",
    images: [
      "https://example.com/main-image.jpg",
      "https://example.com/image1.jpg",
      "https://example.com/image2.jpg",
    ],
    salesStatus: EnableStatus.ENABLE,
    visibilityStatus: EnableStatus.ENABLE,
    storeId: "store_123456789",
  },
  PAGINATION_META: {
    currentPage: 1,
    limit: 30,
    totalItems: 150,
    totalPages: 8,
    hasNext: true,
    hasPrev: false,
  },
} as const;
