import {
  QuoteCakeSize,
  QuoteCream,
  QuoteRequestEntry,
} from "@apps/backend/infra/database/prisma/generated/client";

/**
 * 견적 요청(기획 I-46) 규칙. 숫자는 기획서 "요청서" 표와 같다.
 */
export const QUOTE_REQUEST_LIMITS = {
  /** 지금부터 이 시간 안의 시각은 픽업 시각이 될 수 없다(견적을 적어도 2시간 받게) */
  MIN_LEAD_HOURS: 3,
  /** 견적 마감 = 픽업 시작 1시간 전 */
  DEADLINE_BEFORE_PICKUP_HOURS: 1,
  /** 픽업 날짜를 너무 먼 날로 잡는 실수를 막는다 */
  MAX_DAYS_AHEAD: 365,
  MAX_PHOTOS: 3,
  DESCRIPTION_MAX_LENGTH: 500,
  REQUEST_NOTE_MAX_LENGTH: 200,
  FLAVOR_NOTE_MAX_LENGTH: 30,
  MAX_STORES: 5,
  MIN_QUANTITY: 1,
  MAX_QUANTITY: 50,
  /** "다른 크기"를 골라 직접 적는 글(예: 3호, 15명쯤 먹어요) */
  SIZE_TEXT_MAX_LENGTH: 50,
  /**
   * 예산: 1만원 단위. 손님 화면의 범위 칸(예: 20만~25만원)은 그 상품 값에 맞춰 만들어지므로 여기서는 위아래 끝만 본다.
   * 위 끝은 가게가 보낼 수 있는 견적 금액(QUOTE_LIMITS.UNIT_PRICE_MAX)과 같다(2027-01-02, 전에는 막대라 10만원까지)
   */
  BUDGET_STEP: 10_000,
  BUDGET_MIN: 10_000,
  BUDGET_MAX: 10_000_000,
  /** 한 손님이 동시에 열어 둘 수 있는 요청 수(장난 요청이 운영자 시간을 잡아먹지 않게) */
  MAX_OPEN_PER_CONSUMER: 5,
} as const;

/** 거리 막대에서 고를 수 있는 km. 시·도 전체는 distanceKm 없이 wholeSido */
export const QUOTE_REQUEST_DISTANCE_KM = [1, 2, 3, 4, 5, 10, 20] as const;

export const QUOTE_CAKE_SIZE_LABELS: Record<QuoteCakeSize, string> = {
  LUNCHBOX: "도시락",
  MINI: "미니",
  NO1: "1호",
  NO2: "2호",
  NO3: "3호",
  LARGER: "더 큰",
};

/** 직접 적은 크기(sizeText)의 이름. 적은 글은 손님 글이라 이름에 넣지 않고 따로 보낸다 */
export const QUOTE_OTHER_SIZE_LABEL = "다른 크기";

/** 예산을 안 고른 요청에 보이는 글(가게·손님·운영자 화면이 같게) */
export const QUOTE_BUDGET_UNSET_LABEL = "안 정했어요";

export const QUOTE_CREAM_LABELS: Record<QuoteCream, string> = {
  FRESH_CREAM: "생크림",
  BUTTER_CREAM: "버터크림",
  CREAM_CHEESE: "크림치즈",
};

export const QUOTE_REQUEST_ENTRY_LABELS: Record<QuoteRequestEntry, string> = {
  HOME: "홈",
  SEARCH: "검색",
  MAP: "지도",
  STORE: "가게 상세",
  MYPAGE: "MY",
  DESIGN: "디자인 모음",
  PRODUCT: "상품 상세",
  AI: "AI(챗GPT 등)",
};

/**
 * 참고 사진에서 무엇을 따를지(기획 I-112). ALL은 "전체"이고 다른 것과 같이 오면 ALL만 남긴다.
 * 나머지는 이 순서로 저장한다(가게 화면에 "모양·장식"처럼 늘 같은 순서로 보이게)
 */
export const QUOTE_PHOTO_PARTS = ["ALL", "SHAPE", "COLOR", "DECORATION", "LETTERING"] as const;
export type QuotePhotoPart = (typeof QUOTE_PHOTO_PARTS)[number];

export const QUOTE_PHOTO_PART_LABELS: Record<QuotePhotoPart, string> = {
  ALL: "전체",
  SHAPE: "모양",
  COLOR: "색",
  DECORATION: "장식",
  LETTERING: "글자",
};

/** 참고 사진 한 장의 정보. designId가 null이면 손님이 올린 사진 */
export interface QuotePhotoDetail {
  designId: string | null;
  parts: QuotePhotoPart[];
}

export const QUOTE_REQUEST_ERROR_MESSAGES = {
  NOT_FOUND: "견적 요청을 찾을 수 없어요.",
  INVALID_DATE: "픽업 날짜가 올바르지 않아요.",
  PAST_DATE: "지난 날짜는 고를 수 없어요.",
  TOO_FAR: "픽업 날짜는 1년 안으로 골라 주세요.",
  INVALID_HOURS: "픽업 시간은 '부터'가 '까지'보다 빨라야 해요.",
  TOO_SOON: "지금부터 3시간 안의 시각은 고를 수 없어요. 날짜나 시간을 다시 골라 주세요.",
  PHOTO_OR_DESCRIPTION_REQUIRED: "참고 사진이나 디자인 설명 중 하나는 꼭 넣어 주세요.",
  AREA_REQUIRED: "받을 동네와 거리를 골라 주세요.",
  DISTANCE_REQUIRED: "거리(km)나 시·도 전체 중 하나를 골라 주세요.",
  SIDO_REQUIRED: "시·도 전체로 물어보려면 동네의 시·도가 필요해요.",
  ONLY_STORE_NEEDS_ONE: "'이 가게에만'은 가게 하나를 넣어야 해요.",
  STORE_TARGET_INVALID: "물어볼 가게는 Picake 가게나 지도의 가게 중 하나여야 해요.",
  STORE_NOT_FOUND: "물어볼 가게 중 찾을 수 없는 가게가 있어요.",
  /** 정지·탈퇴한 사장님 가게·예시 스토어(P-91 — 예약 만들기와 같은 글. 전에는 "찾을 수 없는 가게"로 보였다, 12-23) */
  STORE_NOT_ORDERABLE: "지금은 이 가게에 예약할 수 없어요.",
  DUPLICATE_STORE: "같은 가게를 두 번 넣었어요.",
  /** 손님이 채팅에서 차단한 가게(P-81 "차단하면 둘 다 보낼 수 없다" — 가게는 견적을 보낼 수 없다, 12-22 검토) */
  BLOCKED_STORE:
    "차단한 가게에는 견적을 요청할 수 없어요. 그 가게와의 채팅에서 차단을 풀고 다시 보내 주세요.",
  /** 운영자 "가게 추가": 손님이 그 가게를 차단함 */
  ADMIN_BLOCKED_STORE: "손님이 이 가게를 차단해서 넣을 수 없어요.",
  BUDGET_INVALID: "예산을 다시 골라 주세요.",
  /** 크기는 정해 둔 칸·사장님이 적은 크기·직접 적은 크기 중 꼭 하나 */
  SIZE_REQUIRED: "케이크 크기를 골라 주세요.",
  /** 요청서를 쓰는 사이 사장님이 그 크기를 지우거나 숨겼다 */
  SIZE_CHANGED: "사장님이 크기를 바꿨어요. 크기를 다시 골라 주세요.",
  /** 요청서를 쓰는 사이 사장님이 값·크기·옵션을 고쳤다(손님이 본 것과 다른 크기·값이 저장되지 않게) */
  PRODUCT_CHANGED: "사장님이 상품 내용을 바꿨어요. 크기와 예산을 다시 확인해 주세요.",
  TOO_MANY_OPEN: "진행 중인 견적 요청이 많아요. 진행 중인 요청을 닫은 뒤 다시 보내 주세요.",
  NOT_OPEN: "견적을 받는 중인 요청만 닫을 수 있어요.",
  PHOTO_DETAILS_MISMATCH: "사진 정보가 맞지 않아요. 다시 시도해 주세요.",
  /** 상품 화면에서 연 요청인데 그 상품이 없거나 넣은 가게의 상품이 아님(기획 I-01 2026-11-19) */
  PRODUCT_MISMATCH: "상품 정보가 맞지 않아요. 상품 화면에서 다시 시도해 주세요.",
} as const;

export const QUOTE_REQUEST_SUCCESS_MESSAGES = {
  CLOSED: "견적 요청을 닫았어요.",
} as const;

/** 손님 목록 탭: 진행 중 / 지난 요청 */
export const QUOTE_REQUEST_LIST_TABS = ["ONGOING", "PAST"] as const;
export type QuoteRequestListTab = (typeof QUOTE_REQUEST_LIST_TABS)[number];
