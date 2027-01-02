import { QuoteCakeSize, QuoteCream } from "@apps/backend/infra/database/prisma/generated/client";
import {
  QUOTE_BUDGET_UNSET_LABEL,
  QUOTE_CAKE_SIZE_LABELS,
  QUOTE_CREAM_LABELS,
  QUOTE_OTHER_SIZE_LABEL,
} from "@apps/backend/modules/quote-request/constants/quote-request.constants";
import {
  kstDateHourToDate,
  toKstParts,
} from "@apps/backend/modules/quote-request/utils/quote-request-time.util";

/**
 * 견적 요청을 사람이 읽는 한 줄로 바꾼다(운영자 디스코드 알림·관리자 화면·알림톡 변수에 같이 쓴다).
 * 화면 문구는 기획 I-46 SC-14·17과 같다.
 */

/** 0~24시를 "오전 9시"·"오후 2시"·"밤 11시"처럼 */
export function formatHour(hour: number): string {
  const h = hour % 24;
  if (h === 0) return "밤 12시";
  if (h <= 5) return `새벽 ${h}시`;
  if (h <= 11) return `오전 ${h}시`;
  if (h === 12) return "낮 12시";
  if (h <= 20) return `오후 ${h - 12}시`;
  return `밤 ${h - 12}시`;
}

function periodOf(label: string): string {
  return label.split(" ")[0];
}

/** "오후 2시~5시", 오전·오후가 다르면 "오전 11시~오후 2시" */
export function formatHourRange(from: number, to: number): string {
  const a = formatHour(from);
  const b = formatHour(to);
  return periodOf(a) === periodOf(b) ? `${a}~${b.split(" ")[1]}` : `${a}~${b}`;
}

/** "12월 24일(목)" */
export function formatKstDate(date: Date): string {
  const p = toKstParts(date);
  return `${p.month}월 ${p.day}일(${p.weekday})`;
}

/** "12월 23일(수) 밤 11시" */
export function formatKstDateTime(date: Date): string {
  return `${formatKstDate(date)} ${formatHour(toKstParts(date).hour)}`;
}

/**
 * 픽업 줄: "12월 24일(목) 오후 2시~5시" / "12월 24일(목) 아무 때나" /
 * 오늘 "아무 때나"를 3시간 뒤로 본 경우 "11월 9일(일) 오후 7시 이후"
 */
export function formatPickup(input: {
  pickupDate: string;
  pickupHourFrom: number | null;
  pickupHourTo: number | null;
  pickupStartAt: Date;
}): string {
  const dayStart = kstDateHourToDate(input.pickupDate, 0);
  const date = formatKstDate(dayStart);
  if (input.pickupHourFrom !== null && input.pickupHourTo !== null) {
    return `${date} ${formatHourRange(input.pickupHourFrom, input.pickupHourTo)}`;
  }
  if (input.pickupStartAt.getTime() > dayStart.getTime()) {
    return `${date} ${formatHour(toKstParts(input.pickupStartAt).hour)} 이후`;
  }
  return `${date} 아무 때나`;
}

/** 요청서의 크기 칸. 셋 중 하나만 있다(QuoteRequest 모델) */
type QuoteSizeInput = {
  size: QuoteCakeSize | null;
  productSizeLabel: string | null;
};

/** 요청서의 케이크(상품 화면에서 연 요청이면 상품 이름) */
type QuoteCakeInput = QuoteSizeInput & {
  productName: string | null;
  creams: QuoteCream[];
  flavorNote: string | null;
};

/**
 * 크기 이름: "1호" · "2단 (아래 3호 + 위 1호)"(사장님이 적은 크기) · "더 큰 크기" · "다른 크기"(직접 적은 크기).
 * 직접 적은 글은 손님 글이라 여기에 넣지 않는다 — 이 이름은 디스코드·알림톡·채팅 카드·주문 이름에도 쓰인다
 */
export function formatSize(input: QuoteSizeInput): string {
  if (input.productSizeLabel) return input.productSizeLabel;
  if (!input.size) return QUOTE_OTHER_SIZE_LABEL;
  const label = QUOTE_CAKE_SIZE_LABELS[input.size];
  // "더 큰"은 꾸미는 말이라 혼자 쓰면 말이 끊긴다(12-23 검토)
  return label.endsWith("큰") ? `${label} 크기` : label;
}

/** 상품이면 "달력 레터링 케이크 · 1호", 아니면 "1호 케이크". 개수는 상품 이름이나 "케이크" 뒤에 붙인다 */
function cakeBase(input: QuoteCakeInput, count: string): string {
  if (input.productName) return `${input.productName}${count} · ${formatSize(input)}`;
  const size = input.size ? QUOTE_CAKE_SIZE_LABELS[input.size] : formatSize(input);
  return `${size} 케이크${count}`;
}

function flavorPart(input: QuoteCakeInput): string {
  return [...input.creams.map((c) => QUOTE_CREAM_LABELS[c]), input.flavorNote?.trim()]
    .filter((v): v is string => Boolean(v))
    .join("·");
}

/**
 * 견적으로 만든 예약의 주문 이름 "견적 1호 케이크 · 생크림", 상품에서 온 요청이면 "견적 달력 레터링 케이크 · 1호"
 * (개수는 주문 개수로 따로 보여서 넣지 않는다). 주문 목록·알림톡의 상품명 자리에 쓴다(기획 I-01)
 */
export function formatQuoteOrderName(input: QuoteCakeInput): string {
  return [`견적 ${cakeBase(input, "")}`, flavorPart(input)].filter(Boolean).join(" · ");
}

/**
 * "1호 케이크 · 생크림·크림치즈 · 초코 시트", 여러 개면 "도시락 케이크 10개",
 * 상품 화면에서 연 요청이면 "달력 레터링 케이크 · 1호"(2027-01-02).
 * 11-14부터 요청서가 개수·맛·크림을 묻지 않아(늘 1개) 1개는 쓰지 않는다. 그 전 요청은 값이 있으면 그대로
 */
export function formatCake(input: QuoteCakeInput & { quantity: number }): string {
  const count = input.quantity > 1 ? ` ${input.quantity}개` : "";
  return [cakeBase(input, count), flavorPart(input)].filter(Boolean).join(" · ");
}

function toMan(won: number): string {
  const man = won / 10_000;
  return Number.isInteger(man) ? `${man.toLocaleString("ko-KR")}만` : `${man.toFixed(1)}만`;
}

type QuoteBudgetInput = {
  budgetMin: number | null;
  budgetMax: number | null;
  quantity: number;
};

/** 예산을 고른 요청인지(둘 다 없으면 안 정함) */
export function hasBudget(input: Pick<QuoteBudgetInput, "budgetMin" | "budgetMax">): boolean {
  return input.budgetMin !== null || input.budgetMax !== null;
}

/**
 * "5만원까지", "3만~5만원", "15만원 이상", "3만원"(같을 때), 안 골랐으면 "안 정했어요".
 * 2개 이상이면 "1개 3만~5만원"
 */
export function formatBudget(input: QuoteBudgetInput): string {
  const { budgetMin, budgetMax, quantity } = input;
  let text: string;
  if (budgetMin === null && budgetMax === null) return QUOTE_BUDGET_UNSET_LABEL;
  if (budgetMin === null) text = `${toMan(budgetMax!)}원까지`;
  else if (budgetMax === null) text = `${toMan(budgetMin)}원 이상`;
  else if (budgetMax === budgetMin) text = `${toMan(budgetMin)}원`;
  else text = `${toMan(budgetMin)}~${toMan(budgetMax)}원`;
  return quantity > 1 ? `1개 ${text}` : text;
}

/**
 * 운영자·가게가 보는 동네 이름: "서울 양천구 신월동". 신월동·중앙동처럼 같은 이름의 동이 여러 지역에 있어
 * 동 이름만으로는 어디인지 모른다(2026-12-15). 전체 이름이 없는 예전 요청은 "서울 신월동"
 */
export function formatAreaPlace(input: {
  areaName: string | null;
  areaSido: string | null;
  areaFullName?: string | null;
}): string | null {
  if (!input.areaName) return null;
  if (input.areaFullName) return input.areaFullName;
  return input.areaSido ? `${input.areaSido} ${input.areaName}` : input.areaName;
}

/**
 * "연남동 3km 안" / "연남동 · 서울 전체" / "구름베이커리에만"(가게 이름을 모르면 "이 가게에만").
 * fullPlace면 운영자용으로 "서울 마포구 연남동 3km 안"처럼 시·군·구까지 쓴다(formatAreaPlace)
 */
export function formatArea(
  input: {
    onlyDesignatedStores: boolean;
    areaName: string | null;
    areaSido: string | null;
    areaFullName?: string | null;
    distanceKm: number | null;
    onlyStoreName?: string | null;
  },
  options: { fullPlace?: boolean } = {},
): string {
  if (input.onlyDesignatedStores || !input.areaName) {
    return input.onlyStoreName ? `${input.onlyStoreName}에만` : "이 가게에만";
  }
  const place = options.fullPlace ? formatAreaPlace(input) : input.areaName;
  if (input.distanceKm !== null) return `${place} ${input.distanceKm}km 안`;
  return `${place} · ${input.areaSido ?? "시·도"} 전체`;
}
