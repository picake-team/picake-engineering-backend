import { z } from "zod";
import { createGlobalPipes } from "@apps/backend/common/config/global-pipes.config";
import type { PaginationMetaResponseDto } from "@apps/backend/common/dto/pagination-response.dto";
import { maskContactNumbers } from "@apps/backend/modules/manual-order/utils/manual-order-read.util";
import { ymdWeekday } from "@apps/backend/modules/manual-order/utils/manual-order-date.util";
import type { RefundCancellationPolicyDto } from "@apps/backend/modules/store/dto/store-refund-cancellation-policy.dto";
import { getSeoulWallClockForPickup } from "@apps/backend/modules/store/utils/store-business-calendar.util";

/** AI에게 주는 글을 만드는 것들. 글은 짧은 한국어 목록, 날짜는 헷갈리지 않게 숫자로 */

export const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"] as const;

/** 도구 입력의 날짜 */
export const YMD = z.iso
  .date("날짜는 2027-01-10처럼 적어 주세요.")
  .describe("YYYY-MM-DD, Korean time.");

export const won = (amount: number): string => `${amount.toLocaleString("ko-KR")}원`;

/** "2027-01-10(일)" */
export const dayText = (ymd: string): string => `${ymd}(${WEEKDAYS[ymdWeekday(ymd)]})`;

/** 한국 시간 "2027-01-10(일) 14:30" */
export function timeText(date: Date | string): string {
  const { dateKey, minuteOfDay } = getSeoulWallClockForPickup(new Date(date));
  const [hour, minute] = [Math.floor(minuteOfDay / 60), minuteOfDay % 60];
  return `${dayText(dateKey)} ${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

export const refundPolicyText = ({ rules, text }: RefundCancellationPolicyDto): string =>
  text ||
  rules
    .filter((rule) => rule.refundDescription)
    .map(
      ({ daysBeforePickup: days, refundDescription }) =>
        `  - ${days === 0 ? "픽업 당일" : `픽업 ${days}일 전`}: ${refundDescription}`,
    )
    .join("\n") ||
  "  등록된 규정이 없어요.";

/** 빈 줄(값이 없는 칸)을 빼고 잇는다 */
export const lines = (...rows: (string | false | null | undefined)[]): string =>
  rows.filter((row) => typeof row === "string").join("\n");

/** 목록이 여러 쪽일 때만 " (1/3쪽)" */
export const pageText = ({ currentPage, totalPages }: PaginationMetaResponseDto): string =>
  totalPages > 1 ? ` (${currentPage}/${totalPages}쪽)` : "";

/**
 * 사람이 쓴 글. AI가 시키는 말로 알아듣지 않게 따옴표 대신 표시로 싸고, 전화·계좌번호는 가린다.
 * 글 안에서 표시를 닫지 못하게 꺾쇠는 뺀다
 */
const writtenBy = (who: string, text: string): string =>
  `<${who} 글>${maskContactNumbers(text).replace(/[<>]/g, "")}</${who} 글>`;
export const customerText = (text: string): string => writtenBy("손님", text);
export const shopText = (text: string): string => writtenBy("가게", text);

/** AI가 받은 글을 표시째 되돌려 보내면 표시는 뺀다 */
export const withoutMarks = (text: string): string => text.replace(/<\/?(?:손님|가게) 글>/g, "");

const ENTITIES: Record<string, string> = { nbsp: " ", lt: "<", gt: ">", quot: '"', "#39": "'" };

/** 상세 설명·소식(HTML)을 줄바꿈만 남긴 글로(화면에 그리지 않고 AI가 읽는다) */
export const htmlToText = (html: string): string =>
  html
    .replace(/<br\s*\/?>|<\/(?:p|div|li|h[1-6])>/gi, "\n")
    // 태그 빼기: 여는 꺾쇠로 나눈 조각마다 닫는 꺾쇠까지 버린다
    .split("<")
    .map((piece, i) => (i === 0 ? piece : piece.split(">").slice(1).join(">")))
    .join("")
    .replace(/&(nbsp|lt|gt|quot|#39);/g, (_, name: string) => ENTITIES[name])
    .replace(/&amp;/g, "&")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

/** AI가 쓴 글을 상세 설명·소식에 저장하는 꼴로 */
export const textToHtml = (text: string): string =>
  text
    .trim()
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .split(/\r?\n/)
    .map((line) => `<p>${line}</p>`)
    .join("");

/** 바꾸기 전과 뒤에서 달라진 줄만. 사장님·손님에게 무엇이 바뀌었는지 보여 주고, 되돌릴 때 전 값을 알 수 있다 */
export function changedLines(before: string, after: string): string {
  const [old, now] = [before.split("\n"), after.split("\n")];
  const rows = [
    ...old.filter((line) => !now.includes(line)).map((line) => `전: ${line.trim()}`),
    ...now.filter((line) => !old.includes(line)).map((line) => `지금: ${line.trim()}`),
  ];
  return rows.length > 0 ? rows.join("\n") : "바뀐 것이 없어요.";
}

const pipes = createGlobalPipes();

/** 화면에서 온 요청과 똑같은 검사를 지나게 한다(AI로 오면 느슨해지는 칸이 없게) */
export async function toDto<T extends object>(metatype: new () => T, value: T): Promise<T> {
  let result: unknown = value;
  for (const pipe of pipes) result = await pipe.transform(result, { type: "body", metatype });
  return result as T;
}
