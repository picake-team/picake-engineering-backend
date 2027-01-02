import { cutText } from "@apps/backend/common/utils/storable-text.util";

/**
 * 운영자 실시간 알림 문구(기획 I-56, 디스코드 【PICAKE】운영).
 * 지금 단계(첫 실제 가게 확보)에서 운영자가 바로 손을 써야 하는 일만 보낸다. 사람 이름·연락처는 넣지 않고 관리자 화면 링크로 연다.
 */

/** 디스코드 embed 한 칸 최대 1,024자 */
const FIELD_MAX = 1024;

/**
 * 보내는 이름. 웹후크 기본 이름("Captain Hook")으로 보이던 것(12-11 디스코드 검토) — 서버가 보내는 운영 알림은 모두 이 이름.
 * 견적 요청 알림(quote-request-ops-message.util)도 같은 이름을 쓴다.
 */
export const OPS_ALERT_USERNAME = "Picake 서버";

/** 사용자가 적은 이름(가게·장소)은 디스코드 서식(링크·굵게·멘션)이 되지 않게 기호를 뺀다 */
export function plainText(text: string | null | undefined): string {
  return (text ?? "").replace(/[`*_~|[\]()<>#@\\]/g, "").trim();
}

function clip(text: string, max = FIELD_MAX): string {
  return text.length > max ? `${cutText(text, max - 1)}…` : text;
}

/** 주소에서 "서울 마포구"처럼 시·구까지만 */
export function regionOf(address: string | null | undefined): string {
  const parts = plainText(address).split(/\s+/).filter(Boolean);
  return parts.slice(0, 2).join(" ") || "-";
}

export interface OpsAlertContext {
  adminDomain?: string | null;
  /** production이 아니면 "[staging]"처럼 제목 앞에 붙는다 */
  environmentLabel?: string | null;
}

function adminUrl(ctx: OpsAlertContext, path: string | undefined): string | undefined {
  return ctx.adminDomain && path ? `${ctx.adminDomain.replace(/\/$/, "")}${path}` : undefined;
}

/** 알림 색: 기본(주황), 손써야 함(빨강), 지나간 일 알림(회색) */
const COLOR = { default: 0xff653e, urgent: 0xed4245, done: 0x95a5a6 } as const;

function embed(
  ctx: OpsAlertContext,
  input: {
    title: string;
    hint: string;
    /** 관리자 화면 경로. 없으면 링크 없이 */
    path?: string;
    fields: { name: string; value: string; inline?: boolean }[];
    footer: string;
    at: Date;
    color?: keyof typeof COLOR;
  },
) {
  const env = ctx.environmentLabel ? `[${ctx.environmentLabel}] ` : "";
  const url = adminUrl(ctx, input.path);
  return {
    username: OPS_ALERT_USERNAME,
    embeds: [
      {
        title: `${env}${input.title}`,
        description: url ? `[관리자에서 열기](${url}) · ${input.hint}` : input.hint,
        url,
        color: COLOR[input.color ?? "default"],
        fields: input.fields.map((f) => ({ inline: true, ...f, value: clip(f.value || "-") })),
        footer: { text: input.footer },
        timestamp: input.at.toISOString(),
      },
    ],
  };
}

export const SIGNUP_METHOD_LABELS = {
  KAKAO: "카카오",
  GOOGLE: "구글",
  APPLE: "애플",
  NAVER: "네이버",
} as const;
export type SignupMethod = keyof typeof SIGNUP_METHOD_LABELS;

export interface NewSellerAlert {
  id: string;
  method: SignupMethod;
  createdAt: Date;
}

export interface NewStoreAlert {
  id: string;
  name: string;
  roadAddress?: string | null;
  address?: string | null;
  /** 국세청 사업자 확인 결과(기획 P-40). skipped(상용 아님)·없음이면 칸을 넣지 않는다 */
  businessCheck?: "verified" | "suspended" | "unverified" | "skipped";
  /** 예시 스토어를 먼저 둘러본 뒤 만들었는지(가입 뒤 예시 스토어, 2026-12-17) */
  fromDemo?: boolean;
  createdAt: Date;
}

/** 국세청 확인 결과를 운영자에게 보이는 한 줄로 — 확인 못 함·휴업은 운영자가 할 일을 같이 적는다 */
const BUSINESS_CHECK_TEXT: Record<"verified" | "suspended" | "unverified", string> = {
  verified: "정상 영업(사업자등록번호·대표자명·개업일 맞음)",
  suspended: "휴업 중 — 영업하는지 사장님께 확인해 주세요",
  unverified:
    "확인 못 함(국세청 응답 없음) — 관리자 스토어 상세에서 사업자등록번호를 직접 확인해 주세요",
};

export interface NewStoreEntryRequestAlert {
  placeName: string;
  roadAddress?: string | null;
  address?: string | null;
  categoryName?: string | null;
  requestCount: number;
  createdAt: Date;
}

/** 새 사장님 가입 — 스토어 등록 전에 막히지 않게 바로 돕는다 */
export function buildNewSellerMessage(seller: NewSellerAlert, ctx: OpsAlertContext) {
  return embed(ctx, {
    title: "새 사장님 가입",
    hint: "스토어 등록과 처음 상품 등록(대신 해 드림)을 도와 드려요.",
    path: "/seller/members",
    fields: [{ name: "가입 방법", value: SIGNUP_METHOD_LABELS[seller.method] }],
    footer: `사장님 ${seller.id}`,
    at: seller.createdAt,
  });
}

/** 새 스토어 등록 — 상품이 올라가야 손님에게 보인다 */
export function buildNewStoreMessage(store: NewStoreAlert, ctx: OpsAlertContext) {
  return embed(ctx, {
    title: "새 스토어 등록",
    hint: "처음 상품 등록을 도와 드리면 손님 화면에 보여요.",
    path: "/seller/stores",
    fields: [
      { name: "스토어", value: plainText(store.name) },
      { name: "동네", value: regionOf(store.roadAddress || store.address) },
      ...(store.businessCheck && store.businessCheck !== "skipped"
        ? [{ name: "국세청 확인", value: BUSINESS_CHECK_TEXT[store.businessCheck] }]
        : []),
      ...(store.fromDemo
        ? [{ name: "먼저 본 것", value: "예시 스토어를 둘러본 뒤 만들었어요" }]
        : []),
    ],
    footer: `스토어 ${store.id}`,
    at: store.createdAt,
  });
}

/** 손님이 지도에서 입점을 요청한 가게 — "손님이 사장님 가게를 원했어요"로 연락할 이유가 생긴다 */
export function buildNewStoreEntryRequestMessage(
  req: NewStoreEntryRequestAlert,
  ctx: OpsAlertContext,
) {
  // 카카오 업종은 "음식 > 간식 > 제과,베이커리"처럼 온다 — 마지막 단계만
  const category = plainText((req.categoryName ?? "").split(">").pop()) || "-";
  return embed(ctx, {
    title: "손님이 입점을 요청한 가게",
    hint: '"손님이 사장님 가게를 원했어요"로 연락해 보세요.',
    path: "/statistics/store-entry-requests",
    fields: [
      { name: "가게", value: plainText(req.placeName) },
      { name: "동네", value: regionOf(req.roadAddress || req.address) },
      { name: "업종", value: category },
      { name: "이 가게 요청", value: `${req.requestCount}명` },
    ],
    footer: "입점 요청",
    at: req.createdAt,
  });
}

export const CHAT_REPORT_REASON_LABELS = {
  ABUSE: "욕설·비방·괴롭힘",
  SEXUAL: "음란·불쾌한 사진",
  SPAM: "광고·도배",
  FRAUD: "사기가 의심돼요",
  OTHER: "그 밖의 이유",
} as const;

export interface ChatReportAlert {
  id: string;
  reason: keyof typeof CHAT_REPORT_REASON_LABELS;
  /** 누가 신고했나: 손님 / 가게 */
  reporter: "CONSUMER" | "SHOP";
  createdAt: Date;
}

/**
 * 채팅 신고(기획 I-11, 애플 심사 지침 1.2) — 24시간 안에 확인해야 한다.
 * 대화 내용·이름은 넣지 않고 관리자 신고 화면 링크만(열면 열람 기록이 남는다).
 */
export function buildChatReportMessage(report: ChatReportAlert, ctx: OpsAlertContext) {
  return embed(ctx, {
    title: report.reason === "FRAUD" ? "채팅 신고 — 사기 의심" : "채팅 신고",
    hint: "24시간 안에 확인해 가리거나 막아 주세요.",
    path: `/chat-reports/${encodeURIComponent(report.id)}`,
    fields: [
      { name: "사유", value: CHAT_REPORT_REASON_LABELS[report.reason] },
      { name: "신고한 쪽", value: report.reporter === "CONSUMER" ? "손님" : "가게" },
    ],
    footer: `신고 ${report.id}`,
    at: report.createdAt,
  });
}

/** 견적 ②에서 운영자가 손써야 하는 일(기획 I-46·I-11). 대화 내용은 넣지 않는다 */
export type QuoteOpsAlertKind =
  | "CHOSEN_UNENTERED"
  | "UNENTERED_NO_REPLY"
  | "CHOSEN_NO_REPLY"
  | "QUOTE_ARRIVED";

export interface QuoteOpsAlert {
  kind: QuoteOpsAlertKind;
  requestId: string;
  storeName: string;
  at: Date;
}

const QUOTE_OPS_ALERT_TEXT: Record<QuoteOpsAlertKind, { title: string; hint: string }> = {
  CHOSEN_UNENTERED: {
    title: "손님이 입점 전 가게 견적을 골랐어요",
    hint: '그 가게에 "손님이 사장님 견적을 골랐어요"를 DM으로 알리고 관리자에서 "알렸어요"를 눌러 주세요.',
  },
  UNENTERED_NO_REPLY: {
    title: "입점 전 가게가 1시간째 손님 채팅에 답이 없어요",
    hint: "그 가게에 견적 링크를 열어 답해 달라고 DM으로 알려 주세요.",
  },
  CHOSEN_NO_REPLY: {
    title: "손님이 고른 가게가 24시간째 답이 없어요",
    hint: "손님은 다른 견적을 다시 고를 수 있어요. 그 가게에 다시 연락해 보세요.",
  },
  QUOTE_ARRIVED: {
    title: "가게 견적이 들어왔어요",
    hint: "손님에게 알림이 갔어요.",
  },
};

export function buildQuoteOpsMessage(alert: QuoteOpsAlert, ctx: OpsAlertContext) {
  const text = QUOTE_OPS_ALERT_TEXT[alert.kind];
  return embed(ctx, {
    title: text.title,
    hint: text.hint,
    path: `/consumer/quote-requests/${encodeURIComponent(alert.requestId)}`,
    // 입점 전 가게 이름은 손님이 보낸 글 그대로라 서식·링크를 걸러 넣는다(11-16 검토)
    fields: [{ name: "가게", value: plainText(alert.storeName) }],
    footer: `견적 요청 ${alert.requestId}`,
    at: alert.at,
  });
}

/** 관리자 비밀번호·OTP를 바꾸는 화면이 없어, 지금 할 수 있는 순서로 적는다(승인할 사람이 남아 있어야 하므로 새 계정이 먼저) */
const ADMIN_ACCOUNT_REPLACE_HINT = "새 관리자 계정을 만들어 승인한 뒤 이 계정은 탈퇴해 주세요.";

export interface ActAsOtpLockedAlert {
  storeId: string;
  adminUsername: string;
  failures: number;
  lockedUntil: Date;
}

/**
 * 가게 대신 입력 들어가기 OTP를 여러 번 틀려 막음(기획 I-41, 11-18 검토). 관리자 출입증이 새어 누가 코드를 맞히려는 것일 수 있다.
 */
export function buildActAsOtpLockedMessage(alert: ActAsOtpLockedAlert, ctx: OpsAlertContext) {
  return embed(ctx, {
    title: "가게 대신 입력 인증 코드를 여러 번 틀려 막았어요",
    hint: `${kstClock(alert.lockedUntil)}까지 막혀요. 내가 한 게 아니면 로그인이 샜을 수 있어요 — ${ADMIN_ACCOUNT_REPLACE_HINT}`,
    path: "/seller/stores",
    fields: [
      { name: "관리자", value: `\`${alert.adminUsername.replace(/[^A-Za-z0-9_]/g, "")}\`` },
      { name: "틀린 횟수", value: String(alert.failures) },
    ],
    footer: `스토어 ${alert.storeId}`,
    at: new Date(),
  });
}

export interface AdminLoginOtpLockedAlert {
  adminUsername: string;
  failures: number;
  lockedUntil: Date;
}

/**
 * 관리자 로그인 2단계 OTP를 여러 번 틀려 막음(12-22 검토). 비밀번호는 맞힌 뒤라, 비밀번호가 샜을 수 있다.
 */
export function buildAdminLoginOtpLockedMessage(
  alert: AdminLoginOtpLockedAlert,
  ctx: OpsAlertContext,
) {
  return embed(ctx, {
    title: "관리자 로그인 인증 코드를 여러 번 틀려 막았어요",
    hint: `${kstClock(alert.lockedUntil)}까지 막혀요. 내가 한 게 아니면 비밀번호가 샜을 수 있어요 — ${ADMIN_ACCOUNT_REPLACE_HINT}`,
    fields: [
      { name: "관리자", value: `\`${alert.adminUsername.replace(/[^A-Za-z0-9_]/g, "")}\`` },
      { name: "틀린 횟수", value: String(alert.failures) },
    ],
    footer: "관리자 로그인",
    at: new Date(),
  });
}

export interface PhoneVerificationBudgetAlert {
  lastHour: number;
  lastDay: number;
  hourlyMax: number;
  dailyMax: number;
  at: Date;
}

/** 인증번호 문자가 서버 전체 한도에 닿아 막음(번호를 바꿔 가며 보내는 남용 막기, 12-22) */
export function buildPhoneVerificationBudgetMessage(
  alert: PhoneVerificationBudgetAlert,
  ctx: OpsAlertContext,
) {
  return embed(ctx, {
    title: "⚠️ 인증번호 문자가 한도에 닿아 잠시 막았어요",
    hint: "막힌 동안은 새 가입·번호 인증이 안 돼요. 가입이 몰린 게 아니면 번호를 바꿔 가며 문자를 보내는 남용일 수 있어요. 한도는 서버 `PHONE_VERIFICATION_GLOBAL_*`",
    fields: [
      { name: "1시간", value: `${alert.lastHour}건 (한도 ${alert.hourlyMax})` },
      { name: "24시간", value: `${alert.lastDay}건 (한도 ${alert.dailyMax})` },
    ],
    footer: "인증번호 문자",
    at: alert.at,
    color: "urgent",
  });
}

export interface ActAsStartedAlert {
  storeId: string;
  storeName: string;
  adminUsername: string;
  reason: string;
  startedAt: Date;
  expiresAt: Date;
}

/** 한국 시각 HH:mm */
function kstClock(at: Date): string {
  return new Intl.DateTimeFormat("ko-KR", {
    timeZone: "Asia/Seoul",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(at);
}

/**
 * 운영자가 가게 대신 입력을 시작함(기획 I-41). 누가·어느 가게·사유·끝나는 시각만.
 * 다른 관리자가 몰래 들어가도 바로 보이게 하려는 알림이다. 기록은 관리자 스토어 상세에 있다.
 */
export function buildActAsStartedMessage(alert: ActAsStartedAlert, ctx: OpsAlertContext) {
  return embed(ctx, {
    title: "운영자가 가게 대신 입력을 시작했어요",
    hint: `${kstClock(alert.expiresAt)}에 저절로 끝나요.`,
    path: "/seller/stores",
    fields: [
      { name: "스토어", value: plainText(alert.storeName) },
      // 관리자 아이디(영문·숫자·_)는 코드 칸으로 보여 _가 기울임이 되지 않게 한다
      { name: "관리자", value: `\`${alert.adminUsername.replace(/[^A-Za-z0-9_]/g, "")}\`` },
      { name: "사유", value: plainText(alert.reason), inline: false },
    ],
    footer: `스토어 ${alert.storeId}`,
    at: alert.startedAt,
  });
}

/** 한국 시각 "12월 24일(목) 14:00" */
function kstDateTime(at: Date): string {
  const parts = new Intl.DateTimeFormat("ko-KR", {
    timeZone: "Asia/Seoul",
    month: "numeric",
    day: "numeric",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(at);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value ?? "";
  return `${get("month")}월 ${get("day")}일(${get("weekday")}) ${get("hour")}:${get("minute")}`;
}

/** 걸린·남은 시간 "40분" / "3시간 20분" / "24시간"(이틀 안은 시간으로) / "3일 5시간" — 분 단위 반올림 */
export function formatDuration(ms: number): string {
  const totalMinutes = Math.max(0, Math.round(ms / 60_000));
  const totalHours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (totalHours >= 48) {
    const days = Math.floor(totalHours / 24);
    const hours = totalHours % 24;
    return hours > 0 ? `${days}일 ${hours}시간` : `${days}일`;
  }
  if (totalHours > 0) return minutes > 0 ? `${totalHours}시간 ${minutes}분` : `${totalHours}시간`;
  return `${minutes}분`;
}

/**
 * 주문(예약) 알림 재료. 손님 이름·연락처·주소는 넣지 않는다(잠금 화면·디스코드에 남으므로).
 * 심사용 가게(REVIEW-STORE)는 부르는 쪽(OrderOpsAlertService)이 뺀다.
 */
export interface OrderOpsAlert {
  orderId: string;
  orderNumber: string;
  storeId: string;
  storeName: string;
  productName: string | null;
  totalQuantity: number;
  totalPrice: number;
  pickupDate: Date | null;
  /** 견적으로 만든 예약(기획 I-46) */
  fromQuote: boolean;
  createdAt: Date;
}

function orderFields(order: OrderOpsAlert) {
  const name = plainText(order.productName) || "상품";
  const product = order.totalQuantity > 1 ? `${name} ${order.totalQuantity}개` : name;
  return [
    { name: "가게", value: plainText(order.storeName) || "-" },
    { name: order.fromQuote ? "견적 예약" : "상품", value: product },
    { name: "픽업", value: order.pickupDate ? kstDateTime(order.pickupDate) : "-" },
    { name: "금액", value: `${order.totalPrice.toLocaleString("ko-KR")}원` },
  ];
}

/**
 * 손님이 예약을 신청함 — 지금 단계에서는 실제 가게의 첫 예약을 운영자가 바로 알고 돕는다.
 * followUpAt: 사장님이 그때까지 확인하지 않으면 "사장님 미확인"으로 다시 알리는 시각. 없으면(픽업이 신청 1시간 안) 다시 알리지 못해 빨간색으로
 */
export function buildNewOrderMessage(
  order: OrderOpsAlert,
  ctx: OpsAlertContext,
  followUpAt: Date | null,
) {
  const followUp = followUpAt
    ? ` ${kstDateTime(followUpAt)}까지 확인하지 않으면 다시 알려 드려요.`
    : order.pickupDate
      ? " 픽업이 1시간 안이라 다시 알려 드리지 못해요 — 사장님께 바로 연락해 주세요."
      : "";
  return embed(ctx, {
    title: order.fromQuote ? "🛎️ 견적으로 예약 신청이 들어왔어요" : "🛎️ 예약 신청이 들어왔어요",
    hint: `사장님이 확인해야 손님에게 입금 안내가 가요.${followUp}`,
    path: "/seller/stores",
    fields: orderFields(order),
    footer: `주문 ${order.orderNumber}`,
    at: order.createdAt,
    color: !followUpAt && order.pickupDate ? "urgent" : "default",
  });
}

/**
 * 사장님이 예약신청을 아직 확인하지 않음 — 픽업이 다가와(또는 신청 뒤 한참 지나) 운영자가 사장님께 연락해야 하는 때.
 * 확인해야 입금 시간이 흐르고, 픽업 시각이 지나면 확인할 수 없다(기획 P-07).
 */
export function buildOrderUnconfirmedMessage(
  order: OrderOpsAlert,
  ctx: OpsAlertContext,
  now: Date,
) {
  const leftMs = order.pickupDate ? order.pickupDate.getTime() - now.getTime() : null;
  const left =
    leftMs === null
      ? ""
      : leftMs >= 60_000
        ? `픽업까지 ${formatDuration(leftMs)} 남았어요. `
        : "곧 픽업 시각이에요. ";
  return embed(ctx, {
    title: "⏰ 사장님이 아직 예약을 확인하지 않았어요",
    hint: `${left}사장님이 확인해야 손님이 입금할 수 있고, 픽업 시각이 지나면 확인할 수 없어요 — 사장님께 연락해 주세요.`,
    path: "/seller/stores",
    fields: [
      ...orderFields(order),
      { name: "신청", value: `${formatDuration(now.getTime() - order.createdAt.getTime())} 전` },
    ],
    footer: `주문 ${order.orderNumber}`,
    at: now,
    color: "urgent",
  });
}

/**
 * 자동 취소 이유.
 * - SELLER_UNCONFIRMED: 사장님이 예약신청을 확인하지 않음(픽업 다음 날 9시, 기획 P-07)
 * - PAYMENT_EXPIRED: 입금 마감까지 손님이 입금 완료를 누르지 않음
 * - PAYMENT_CLAIMED_LATE: 손님이 입금 마감 뒤에 입금 완료를 누르거나 "입금했어요"로 취소를 보냄(그 순간 취소됐거나, 먼저 취소된 주문에 뒤늦게) —
 *   실제로 입금했을 수 있어 더 급하다. 먼저 취소됐으면 PAYMENT_EXPIRED 알림도 그때 갔다
 */
export type OrderAutoCancelReason =
  | "SELLER_UNCONFIRMED"
  | "PAYMENT_EXPIRED"
  | "PAYMENT_CLAIMED_LATE";

const AUTO_CANCEL_TEXT: Record<
  OrderAutoCancelReason,
  { title: string; hint: string; color: keyof typeof COLOR }
> = {
  SELLER_UNCONFIRMED: {
    title: "↩️ 사장님이 확인하지 않아 예약이 자동 취소됐어요",
    hint: "입금 전이라 돈은 오가지 않았어요. 사장님께 왜 확인하지 못했는지 물어봐 주세요.",
    color: "done",
  },
  PAYMENT_EXPIRED: {
    title: "↩️ 입금 마감이 지나 예약이 자동 취소됐어요",
    hint: "마감까지 손님이 입금 완료를 누르지 않았어요. 입금하고 누르지 않았을 수도 있으니 사장님께 통장을 확인해 달라고 해 주세요. 손님이 뒤늦게 누르면 따로 알려 드려요.",
    color: "done",
  },
  PAYMENT_CLAIMED_LATE: {
    title: "↩️ 손님이 입금 마감 뒤에 입금했다고 알렸어요(예약은 취소됨)",
    hint: "손님이 실제로 입금했을 수 있어요. 사장님께 통장을 확인해 달라고 하고, 들어왔으면 환불하거나 다시 예약하도록 도와 주세요.",
    color: "urgent",
  },
};

/** 자동 취소(기획 F-60·P-07) — 사장님 미확인이든 입금 마감이든 첫 실제 주문을 잃는 일이라 알린다 */
export function buildOrderAutoCanceledMessage(
  order: OrderOpsAlert,
  reason: OrderAutoCancelReason,
  ctx: OpsAlertContext,
  at: Date,
) {
  const text = AUTO_CANCEL_TEXT[reason];
  return embed(ctx, {
    title: text.title,
    hint: text.hint,
    path: "/seller/stores",
    fields: orderFields(order),
    footer: `주문 ${order.orderNumber}`,
    at,
    color: text.color,
  });
}

/** 알림톡·문자 실패 이유에서 전화번호 같은 긴 숫자를 가리고 짧게 */
export function describeAlimtalkError(e: unknown): string {
  const err = (e ?? {}) as {
    _tag?: string;
    name?: string;
    message?: string;
    errorCode?: string;
    errorMessage?: string;
    failedMessageList?: ReadonlyArray<{ statusCode?: string; statusMessage?: string }>;
  };
  const failed = err.failedMessageList?.[0];
  let text: string;
  if (failed && (failed.statusCode || failed.statusMessage)) {
    text = `${failed.statusCode ?? ""} ${failed.statusMessage ?? ""}`;
  } else if (err.errorCode || err.errorMessage) {
    text = `${err.errorCode ?? ""} ${err.errorMessage ?? ""}`;
  } else {
    let message = "";
    try {
      message = err.message ?? String(e);
    } catch {
      message = "";
    }
    text = `${err._tag ?? err.name ?? "Error"}: ${message}`;
  }
  // 서식 기호를 먼저 빼고(plainText) 가린다 — 가림 표시가 지워지지 않게
  const masked = plainText(text)
    .replace(/\d[\d\s-]{6,}\d/g, "(번호 가림)")
    .replace(/\s+/g, " ");
  return clip(masked || "알 수 없음", 300);
}

export interface AlimtalkFailureAlert {
  /** 무슨 알림톡이었나(예: "주문 알림(손님)") */
  purpose: string;
  templateId: string;
  reason: string;
  /** 이 알림 앞 10분 동안 같은 템플릿에서 더 실패해 따로 알리지 않은 수 */
  suppressed: number;
  at: Date;
}

/** 알림톡을 보내지 못함 — 템플릿·발신 프로필이 깨지면 모든 손님·사장님 알림톡이 같이 멈춘다 */
export function buildAlimtalkFailureMessage(alert: AlimtalkFailureAlert, ctx: OpsAlertContext) {
  return embed(ctx, {
    title: "⚠️ 알림톡을 보내지 못했어요",
    hint: "앱 알림·푸시는 따로 가요. 계속 실패하면 솔라피 콘솔에서 템플릿·발신 프로필을 확인해 주세요. 같은 템플릿은 10분에 한 번만 알려요.",
    fields: [
      // 무슨 알림톡인지는 코드가 정한 글이라 그대로(괄호 유지)
      { name: "무슨 알림톡", value: alert.purpose || "-" },
      { name: "템플릿", value: `\`${alert.templateId.replace(/[^A-Za-z0-9_-]/g, "")}\`` },
      { name: "이유", value: alert.reason, inline: false },
      ...(alert.suppressed > 0
        ? [{ name: "같은 실패 더", value: `${alert.suppressed}번(10분 안)`, inline: false }]
        : []),
    ],
    footer: "알림톡 실패",
    at: alert.at,
    color: "urgent",
  });
}

/** 앱 알림을 보내지 못함 — 휴대폰 하나가 아니라 구글·애플 키나 장애라 모든 앱 알림이 같이 멈췄을 수 있다 */
export function buildPushFailureMessage(alert: VerificationSmsFailureAlert, ctx: OpsAlertContext) {
  return embed(ctx, {
    title: "⚠️ 앱 알림을 보내지 못했어요",
    hint: "손님·사장님 휴대폰 알림이 안 갔을 수 있어요(알림톡은 따로 가요). 한 번뿐이면 구글·애플의 잠깐 장애예요. 계속 실패하면 파이어베이스 서비스 키와 애플 알림 키를 확인해 주세요. 10분에 한 번만 알려요.",
    fields: [
      { name: "이유", value: alert.reason, inline: false },
      ...(alert.suppressed > 0
        ? [{ name: "같은 실패 더", value: `${alert.suppressed}번(10분 안)`, inline: false }]
        : []),
    ],
    footer: "앱 알림 실패",
    at: alert.at,
    color: "urgent",
  });
}

export interface VerificationSmsFailureAlert {
  reason: string;
  /** 앞 10분 동안 더 실패해 따로 알리지 않은 수 */
  suppressed: number;
  at: Date;
}

/** 인증번호 문자를 보내지 못함 — 문자가 막히면 구글·애플로는 가입할 수 없다(카카오·네이버는 받은 번호로 문자 없이, 12-23 검토) */
export function buildVerificationSmsFailureMessage(
  alert: VerificationSmsFailureAlert,
  ctx: OpsAlertContext,
) {
  return embed(ctx, {
    title: "⚠️ 인증번호 문자를 보내지 못했어요",
    hint: "구글·애플로 가입하는 손님·사장님과 번호 바꾸기가 막혀요(카카오·네이버 가입은 대부분 문자 없이 돼요). 계속 실패하면 솔라피 콘솔에서 잔액·발신번호를 확인해 주세요. 한 번뿐이면 그 번호만의 문제일 수 있어요. 10분에 한 번만 알려요.",
    fields: [
      // 솔라피가 오류 글에 문자 본문을 되돌려 줘도 6자리 인증번호가 디스코드에 남지 않게(상태 코드는 4자리라 남는다)
      { name: "이유", value: alert.reason.replace(/\d{5,}/g, "(숫자 가림)"), inline: false },
      ...(alert.suppressed > 0
        ? [{ name: "같은 실패 더", value: `${alert.suppressed}번(10분 안)`, inline: false }]
        : []),
    ],
    footer: "인증번호 문자 실패",
    at: alert.at,
    color: "urgent",
  });
}

/** 솔라피가 말없이 멈추는 까닭(SolapiHealthService가 하루 한 번 본다, 12-23 검토) */
export type SolapiHealthProblem =
  | { kind: "UNREACHABLE"; reason: string }
  | { kind: "LOW_BALANCE"; won: number }
  | { kind: "SENDER_MISSING" }
  | { kind: "SENDER_INACTIVE"; status: string }
  | { kind: "SENDER_EXPIRING"; days: number; expireAt: Date };

function solapiHealthField(problem: SolapiHealthProblem): { name: string; value: string } {
  switch (problem.kind) {
    case "UNREACHABLE":
      return {
        name: "솔라피에 물어보지 못했어요",
        value: `${problem.reason} — API 키가 꺼졌을 수 있어요(콘솔 → API Key 관리)`,
      };
    case "LOW_BALANCE":
      return {
        name: "잔액이 얼마 안 남았어요",
        value: `${problem.won.toLocaleString("ko-KR")}원 — 콘솔에서 충전해 주세요`,
      };
    case "SENDER_MISSING":
      return {
        name: "발신번호가 목록에 없어요",
        value: "콘솔 → 발신번호에서 다시 등록해 주세요",
      };
    case "SENDER_INACTIVE":
      return {
        name: "발신번호를 쓸 수 없는 상태예요",
        value: `${problem.status} — 콘솔 → 발신번호를 확인해 주세요`,
      };
    case "SENDER_EXPIRING": {
      const day = new Intl.DateTimeFormat("ko-KR", {
        timeZone: "Asia/Seoul",
        month: "long",
        day: "numeric",
      }).format(problem.expireAt);
      const when =
        problem.days < 0
          ? `${day}에 끝났어요`
          : problem.days === 0
            ? "오늘 끝나요"
            : `${problem.days}일 뒤(${day}) 끝나요`;
      return {
        name: `발신번호 인증이 ${when}`,
        value: "저절로 연장되지 않아요. 콘솔 → 발신번호에서 연장해 주세요(그 번호로 본인 인증)",
      };
    }
  }
}

export function buildSolapiHealthMessage(
  alert: { problems: SolapiHealthProblem[]; at: Date },
  ctx: OpsAlertContext,
) {
  // 만료가 아직 넉넉히 남은 것만이면 주황, 이미 멈췄거나 곧 멈추면 빨강
  const urgent = alert.problems.some((p) => p.kind !== "SENDER_EXPIRING" || p.days <= 7);
  return embed(ctx, {
    title: "⚠️ 문자·알림톡이 멈출 수 있어요 (솔라피)",
    hint: "그대로 두면 가입 인증번호 문자(구글·애플 가입, 번호 바꾸기)와 손님·사장님 알림톡이 가지 않아요. console.solapi.com에서 고쳐 주세요.",
    fields: alert.problems.map((p) => ({ ...solapiHealthField(p), inline: false })),
    footer: "솔라피 상태 (매일 10시에 봐요)",
    at: alert.at,
    color: urgent ? "urgent" : "default",
  });
}

/**
 * 같은 일의 알림을 일정 시간에 한 번만 보낸다(메모리, 서버를 다시 켜면 처음부터).
 * take()가 숫자를 돌려주면 지금 보낸다(그 숫자는 그동안 참은 개수), null이면 참는다.
 */
export class OpsAlertThrottle {
  private readonly state = new Map<string, { lastSentAt: number; suppressed: number }>();

  constructor(private readonly windowMs: number) {}

  take(key: string, now: number): number | null {
    const s = this.state.get(key);
    if (s && now - s.lastSentAt < this.windowMs) {
      s.suppressed += 1;
      return null;
    }
    const suppressed = s?.suppressed ?? 0;
    this.state.set(key, { lastSentAt: now, suppressed: 0 });
    return suppressed;
  }

  /** 창이 끝났을 때 참은 것이 있으면 그 수를 돌려주고 비운다(그 시각을 새 창의 시작으로) */
  flush(key: string, now: number): number {
    const s = this.state.get(key);
    if (!s || s.suppressed === 0) return 0;
    const suppressed = s.suppressed;
    this.state.set(key, { lastSentAt: now, suppressed: 0 });
    return suppressed;
  }

  /** 다음 창이 끝나는 시각(ms). 기록이 없으면 null */
  windowEndsAt(key: string): number | null {
    const s = this.state.get(key);
    return s ? s.lastSentAt + this.windowMs : null;
  }
}

/** 모르는 AI 앱이 계정 연결을 요청해 막음(기획 I-110) — 진짜 AI면 `AI_APPS`에 더해야 그 AI를 쓰는 사람이 연결할 수 있다 */
export function buildAiRefusedMessage(host: string, at: Date, ctx: OpsAlertContext) {
  return embed(ctx, {
    title: "🤖 모르는 AI 앱이 계정 연결을 요청했어요",
    hint: "막아 두었어요. 쓸 만한 AI면 Claude에게 \"AI 연결에 더해줘\"라고 말해 주세요",
    fields: [{ name: "돌아갈 곳", value: plainText(host), inline: false }],
    footer: "AI 연결 · 같은 곳은 하루 한 번만 알려요",
    at,
    color: "done",
  });
}
