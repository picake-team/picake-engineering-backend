import { SWAGGER_EXAMPLES as PRODUCT_SWAGGER_EXAMPLES } from "@apps/backend/modules/product/constants/product.constants";
import { SWAGGER_EXAMPLES as STORE_SWAGGER_EXAMPLES } from "@apps/backend/modules/store/constants/store.constants";
import { SWAGGER_EXAMPLES as USER_SWAGGER_EXAMPLES } from "@apps/backend/modules/auth/constants/auth.constants";

/**
 * 주문 관련 에러 메시지
 */
export const ORDER_ERROR_MESSAGES = {
  NOT_FOUND: "주문을 찾을 수 없어요.",
  FORBIDDEN: "해당 주문에 대한 권한이 없어요.",
  PRODUCT_NOT_FOUND: "상품을 찾을 수 없어요.",
  QUOTE_ORDER_NO_OPTIONS:
    "견적으로 만든 예약은 옵션을 바꿀 수 없어요. 바꿀 내용은 채팅으로 가게에 알려 주세요.",
  QUOTE_ALREADY_RESERVED: "이미 이 견적으로 예약했어요. 내 예약에서 확인해 주세요.",
  /** 견적 예약을 누르는 사이 다른 화면에서 다른 견적을 고름 */
  QUOTE_CHOICE_CHANGED: "고른 견적이 바뀌었어요. 화면을 새로 고친 뒤 다시 예약해 주세요.",
  /** 견적 예약 중 사장님이 금액을 고침(견적 모듈 RESERVE_PRICE_CHANGED와 같은 글) */
  QUOTE_PRICE_CHANGED: "사장님이 견적을 고쳤어요. 바뀐 금액을 확인하고 다시 예약해 주세요.",
  PICKUP_IN_PAST: "지난 시각은 고를 수 없어요. 픽업 시간을 다시 골라 주세요.",
  PRODUCT_INACTIVE: "판매중지된 상품이에요.",
  PRODUCT_NOT_AVAILABLE: "구매할 수 없는 상품이에요.",
  /** 견적 받기 상품은 예약신청 대신 견적 요청(기획 I-01 2026-11-19). 옛 화면·API 직접 호출을 막는다 */
  PRODUCT_QUOTE_ONLY: "이 케이크는 견적으로 예약해요. '이 디자인으로 견적 받기'를 눌러 주세요.",
  STORE_NOT_FOUND: "스토어를 찾을 수 없어요.",
  /** 정지·탈퇴한 사장님 가게(11-15 운영자: 손님 목록·주문 만들기에서 뺀다) */
  STORE_NOT_ORDERABLE: "지금은 이 가게에 예약할 수 없어요.",
  STORE_NOT_OWNED: "해당 스토어에 대한 권한이 없어요.",
  INVALID_ORDER_ITEMS: "예약 내용이 올바르지 않아요. 상품을 다시 골라 주세요.",
  INVALID_TOTAL_QUANTITY: "총 수량이 올바르지 않아요.",
  INVALID_TOTAL_PRICE: "총 금액이 올바르지 않아요.",
  INVALID_STATUS_TRANSITION: "현재 주문 상태에서 요청한 상태로 변경할 수 없어요.",
  PICKUP_PASSED_CANNOT_CONFIRM:
    "픽업 시간이 지난 예약은 확인할 수 없어요. 손님과 날짜를 다시 정하거나 예약을 취소해 주세요.",
  SAME_STATUS: "이미 해당 상태예요.",
  /** 사장님이 예약을 보는 사이 손님이 옵션·픽업 시간을 바꿈. 금액이 달라졌을 수 있어 다시 보고 누르게 한다(2027-01-02) */
  RESERVATION_CHANGED: "손님이 방금 예약을 바꿨어요. 바뀐 내용을 확인하고 다시 눌러 주세요.",
  EXTRA_PRICE_INVALID: "추가 금액은 1,000,000원까지 적을 수 있어요.",
  EXTRA_PRICE_REASON_REQUIRED: "추가 금액과 추가 내용을 함께 적어 주세요.",
  EXTRA_PRICE_REASON_TOO_LONG: "추가 내용은 50자까지 적을 수 있어요.",
  EXTRA_PRICE_ONLY_ON_CONFIRM: "추가 금액은 예약을 확인할 때만 더할 수 있어요.",
  /** 견적 예약은 견적 금액 그대로(기획 P-88) */
  EXTRA_PRICE_NOT_FOR_QUOTE: "견적으로 만든 예약은 금액을 더할 수 없어요.",
  PAYMENT_PENDING_EXPIRED: "입금 가능 시간이 지나 예약이 취소됐어요.",
  /** 마감 뒤 "입금했어요"로 환불 계좌를 보냄 — 취소는 그대로지만 신고와 계좌는 남겼다는 것까지 알린다(P-20) */
  PAYMENT_PENDING_EXPIRED_CLAIM_SAVED:
    "입금 가능 시간이 지나 예약이 취소됐어요. 알려 주신 계좌는 남겨 두었고, 입금이 확인되면 환불해 드려요.",
  INVALID_USER_ORDER_ACTION: "지금 이 주문에 대해 수행할 수 없는 작업이에요.",
  SELLER_CANCEL_REASON_REQUIRED: "예약 취소(취소완료) 시 취소 사유를 입력해 주세요.",
  SELLER_NO_SHOW_REASON_REQUIRED: "노쇼 처리 시 노쇼 사유를 입력해 주세요.",
  SELLER_CANCEL_REFUND_PENDING_REASON_REQUIRED: "취소환불대기로 변경할 때 사유를 입력해 주세요.",
  ORDER_CREATE_FAILED: "예약을 만들지 못했어요. 잠시 후 다시 시도해 주세요.",
  TOO_MANY_ORDERS: "오늘은 예약을 더 할 수 없어요. 내일 다시 해 주세요.",
  TOO_MANY_ORDERS_FOR_PHONE:
    "이 번호로는 오늘 예약을 더 할 수 없어요. 예약자 번호를 내 번호로 바꾸거나 내일 다시 해 주세요.",
  /** 픽업 일시가 스토어 영업 캘린더(정기 휴무·표준 시간·일별 예외)에 맞지 않음 */
  PICKUP_OUTSIDE_STORE_BUSINESS_HOURS:
    "고른 픽업 시간은 가게 영업시간이 아니에요. 다시 골라 주세요.",
  /** 구매자가 옵션을 고르는 사이 판매자가 사이즈·추가 옵션을 바꿈 (409) */
  PRODUCT_OPTIONS_CHANGED: "판매자가 상품 옵션을 변경했어요. 옵션을 다시 선택해주세요.",
  SIZE_REQUIRED: "사이즈를 선택해주세요.",
  REQUIRED_OPTION_MISSING: "필수 옵션을 모두 선택해주세요.",
  INVALID_OPTION_SELECTION: "선택한 옵션을 다시 확인해주세요.",
  INVALID_OPTION_TEXT: "입력한 옵션 문구를 다시 확인해주세요.",
  INVALID_OPTION_IMAGE: "첨부한 사진을 다시 확인해주세요.",
} as const;

/** 사장님이 예약을 확인할 때 더하는 추가 금액(기획 F-26). 한도는 옵션 하나에 붙는 금액과 같다(CUSTOM_OPTION_LIMITS.MAX_CHOICE_PRICE) */
export const ORDER_EXTRA_PRICE_LIMITS = {
  MAX_PRICE: 1_000_000,
  MAX_REASON_LENGTH: 50,
} as const;

/** 사장님이 정지돼 취소된 예약의 까닭 — 손님 주문 상세와 알림톡(#{취소사유})에 그대로 보인다 */
export const ORDER_SELLER_SUSPENDED_CANCEL_REASON =
  "가게 사정으로 예약을 이어 갈 수 없게 되었어요. 아직 입금하지 않으셨다면 입금하지 말아 주세요. 이미 입금하셨다면 고객센터로 알려 주세요.";

/**
 * 24시간 안에 만들 수 있는 예약 수. 예약마다 사장님과 예약자 번호로 알림톡이 가는데, 예약자 번호는 인증하지 않는다.
 * 막지 않으면 모르는 사람 번호를 적어 픽케이크 이름으로 계속 보낼 수 있다
 */
export const ORDER_DAILY_LIMIT = {
  PER_CONSUMER: 10,
  /** 가입한 자기 번호가 아닌 같은 번호로(여러 계정을 합쳐서) */
  PER_OTHER_PHONE: 3,
} as const;

/**
 * 주문 관련 성공 메시지 상수
 */
export const ORDER_SUCCESS_MESSAGES = {
  ORDER_CREATED: "주문이 성공적으로 생성됐어요.",
} as const;

/**
 * 주문 상태 enum
 */
export enum OrderStatus {
  RESERVATION_REQUESTED = "RESERVATION_REQUESTED", // 예약신청
  PAYMENT_PENDING = "PAYMENT_PENDING", // 입금대기
  PAYMENT_COMPLETED = "PAYMENT_COMPLETED", // 입금완료
  CONFIRMED = "CONFIRMED", // 예약확정
  PICKUP_PENDING = "PICKUP_PENDING", // 픽업대기
  PICKUP_COMPLETED = "PICKUP_COMPLETED", // 픽업완료
  CANCEL_COMPLETED = "CANCEL_COMPLETED", // 취소완료
  CANCEL_REFUND_PENDING = "CANCEL_REFUND_PENDING", // 취소환불대기
  CANCEL_REFUND_COMPLETED = "CANCEL_REFUND_COMPLETED", // 취소환불완료
  NO_SHOW = "NO_SHOW", // 노쇼
}

/** 회원 탈퇴를 막는 진행 중 주문 상태 (종료·취소·환불완료·노쇼 제외) */
export const ORDER_STATUSES_BLOCKING_ACCOUNT_WITHDRAWAL: OrderStatus[] = [
  OrderStatus.RESERVATION_REQUESTED,
  OrderStatus.PAYMENT_PENDING,
  OrderStatus.PAYMENT_COMPLETED,
  OrderStatus.CONFIRMED,
  OrderStatus.PICKUP_PENDING,
  OrderStatus.CANCEL_REFUND_PENDING,
];

/**
 * 사용자 주문 화면에서 후기 관련 UI 분기용
 */
export enum OrderMyReviewUiStatus {
  /** 픽업 완료 전·취소 등 후기 작성/조회 UI 대상 아님 */
  NOT_AVAILABLE = "NOT_AVAILABLE",
  /** 픽업 완료·미작성·삭제로 재작성 불가 아님 → 후기 작성 가능 */
  WRITABLE = "WRITABLE",
  /** 주문에 연결된 후기 존재 → 작성 후기 보기 이동용 */
  WRITTEN = "WRITTEN",
  /** 연결 후기 삭제로 동일 주문 재작성 불가 */
  WITHDRAWN = "WITHDRAWN",
}

/**
 * 주문 정렬 타입 enum
 */
export enum OrderSortBy {
  LATEST = "LATEST", // 최신순
  OLDEST = "OLDEST", // 오래된순
  PRICE_DESC = "PRICE_DESC", // 금액 높은순
  PRICE_ASC = "PRICE_ASC", // 금액 낮은순
  PICKUP_ASC = "PICKUP_ASC", // 픽업 가까운 순(픽업 일시 오름차순, 판매자 앱 처리할 것·진행 중)
  PICKUP_DESC = "PICKUP_DESC", // 픽업 최근 순(픽업 일시 내림차순, 판매자 앱 지난 주문)
}

/**
 * 주문 타입 enum (픽업 예정/지난 예약/끝난 주문)
 */
export enum OrderType {
  UPCOMING = "UPCOMING", // 픽업 예정
  PAST = "PAST", // 지난 예약(픽업 일시가 지났거나 끝난 주문)
  FINISHED = "FINISHED", // 끝난 주문(픽업완료·노쇼·취소완료·취소환불완료만, 픽업 일시와 무관) — 판매자 앱 지난 주문 탭
}

/**
 * Swagger 예시 데이터
 */
const ORDER_ITEM_EXAMPLE = {
  id: "QXZw02vBqVXNQ29c4w9n9ZdH",
  orderId: "QXZw02vBqVXNQ29c4w9n9ZdG", // 주문 ID (관계 필드)
  // 사이즈 옵션 정보
  sizeId: "size_abcd1234",
  sizeDisplayName: "도시락",
  sizeLengthCm: 8,
  sizeDescription: "1인용",
  sizePrice: 25000,
  // 기타 옵션
  // 추가 옵션 (주문 시점 스냅샷)
  selectedOptions: [
    {
      optionId: "opt_lettering",
      type: "TEXT",
      name: "레터링 문구",
      text: "생일 축하해",
      price: 0,
    },
    {
      optionId: "opt_candle01",
      type: "SINGLE_SELECT",
      name: "초 추가",
      choices: [{ id: "choice_candle_big", label: "큰초", price: 1000 }],
      price: 1000,
    },
  ],
  optionsPrice: 1000,
  letteringMessage: "생일 축하해",
  requestMessage: "케이크 박스에 리본 부탁드려요",
  quantity: 1,
  itemPrice: 76000, // 기본 가격(50000) + 사이즈(25000) + 추가 옵션(1000)
  imageUrls: [],
  createdAt: new Date("2024-01-15T12:00:00.000Z"),
  updatedAt: new Date("2024-01-15T12:00:00.000Z"),
} as const;

export const SWAGGER_EXAMPLES = {
  ORDER_DATA: {
    id: "QXZw02vBqVXNQ29c4w9n9ZdG",
    orderNumber: "ORD-20240101-001",
    userId: USER_SWAGGER_EXAMPLES.CONSUMER_DATA.id,
    productId: PRODUCT_SWAGGER_EXAMPLES.PRODUCT_DATA.id,
    productName: PRODUCT_SWAGGER_EXAMPLES.PRODUCT_DATA.name,
    productImages: PRODUCT_SWAGGER_EXAMPLES.PRODUCT_DATA.images,
    storeId: STORE_SWAGGER_EXAMPLES.ID,
    storeName: STORE_SWAGGER_EXAMPLES.NAME,
    storePhoneNumber: STORE_SWAGGER_EXAMPLES.PHONE_NUMBER,
    storeKakaoChannelId: STORE_SWAGGER_EXAMPLES.KAKAO_CHANNEL_ID,
    storeInstagramId: STORE_SWAGGER_EXAMPLES.INSTAGRAM_ID,
    storeBankName: STORE_SWAGGER_EXAMPLES.BANK_NAME,
    storeBankAccountNumber: STORE_SWAGGER_EXAMPLES.BANK_ACCOUNT_NUMBER,
    storeAccountHolderName: STORE_SWAGGER_EXAMPLES.ACCOUNT_HOLDER_NAME,
    storeRefundCancellationPolicy: STORE_SWAGGER_EXAMPLES.REFUND_CANCELLATION_POLICY,
    totalQuantity: 2,
    totalPrice: 140000,
    extraPrice: 0,
    extraPriceReason: null as null,
    productOptionsVersion: 3,
    pickupDate: new Date("2024-01-15T14:00:00.000Z"),
    pickupAddress: STORE_SWAGGER_EXAMPLES.ADDRESS,
    pickupRoadAddress: STORE_SWAGGER_EXAMPLES.ROAD_ADDRESS,
    pickupDetailAddress: STORE_SWAGGER_EXAMPLES.DETAIL_ADDRESS,
    pickupZonecode: STORE_SWAGGER_EXAMPLES.ZONECODE,
    pickupLatitude: STORE_SWAGGER_EXAMPLES.LATITUDE,
    pickupLongitude: STORE_SWAGGER_EXAMPLES.LONGITUDE,
    orderStatus: OrderStatus.RESERVATION_REQUESTED,
    paymentPendingAt: null as null,
    paymentPendingDeadlineAt: null as null,
    paymentPendingExpiredAt: null as null,
    reservationExpiredAt: null as null,
    canceledAt: null as null,
    depositorName: null as null,
    reservationContactName: "김예약",
    reservationPhone: "01012345678",
    userCancelReason: null as null,
    sellerCancelReason: null as null,
    sellerNoShowReason: null as null,
    refundRequestReason: null as null,
    refundBankName: null as null,
    refundBankAccountNumber: null as null,
    refundAccountHolderName: null as null,
    sellerCancelRefundPendingReason: null as null,
    adminRefundRevertReason: null as null,
    adminRefundRevertedAt: null as null,
    orderItems: [ORDER_ITEM_EXAMPLE],
    createdAt: new Date("2024-01-01T12:00:00.000Z"),
    updatedAt: new Date("2024-01-01T12:00:00.000Z"),
    myReviewUiStatus: OrderMyReviewUiStatus.NOT_AVAILABLE,
    linkedProductReviewId: null as null,
  },
  ORDER_ITEM: ORDER_ITEM_EXAMPLE,
} as const;
