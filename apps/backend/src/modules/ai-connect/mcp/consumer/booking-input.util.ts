import { z } from "zod";
import { isRealYmdDateString } from "@apps/backend/common/decorators/date-query.decorator";
import {
  lines,
  refundPolicyText,
  shopText,
} from "@apps/backend/modules/ai-connect/mcp/ai-text.util";
import type { RefundCancellationPolicyDto } from "@apps/backend/modules/store/dto/store-refund-cancellation-policy.dto";

const PICKUP_MESSAGE = "픽업 시각은 2027-01-10T14:00처럼 적어 주세요.";

/** 예약을 만들거나 바꾸는 도구가 같이 받는 칸 */
export const PICKUP_AT = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/, PICKUP_MESSAGE)
  .refine((value) => isRealYmdDateString(value.slice(0, 10)), PICKUP_MESSAGE)
  .describe("Pickup time in Korea, YYYY-MM-DDTHH:mm, on the hour or half hour.");

export const AGREED_TOTAL = z
  .number()
  .int()
  .positive()
  .describe("The total price in won the user said yes to. Refused if it is different now.");

export const USER_AGREED = z
  .literal(true)
  .describe(
    "true only after the user has seen the pickup time, the total and every line under '예약 전에 알려 드릴 것', and clearly said yes.",
  );

export const kstToIso = (pickupAt: string): string =>
  new Date(`${pickupAt}:00+09:00`).toISOString();

/**
 * 예약신청을 보내기 전에 손님이 봐야 하는 것. 예약 창의 "필수 동의 항목" 아래 글과 같은 내용이다
 * (web-user `ReservationContactAgreements.tsx`). 거래 당사자 줄은 전자상거래법 제20조 ①이 청약 전에 알리라고 한다
 */
export function quoteBookingNotes(policy: RefundCancellationPolicyDto): string {
  return lines(
    "### 예약 전에 알려 드릴 것",
    "- 거래 당사자: 두루랩스는 통신판매중개자로서 통신판매의 당사자가 아니에요. 예약한 케이크와 거래에 대한 책임은 가게에 있어요.",
    "- 결제: 계좌이체로 해요. 가게가 예약을 확인하면 입금 정보를 알려 드려요.",
    `- 가게의 환불·취소 규정:\n${shopText(refundPolicyText(policy))}`,
    "- 노쇼하면 서비스 이용이 제한될 수 있어요.",
    "- 픽업 날짜는 예약신청 상태에서만 바꿀 수 있어요. 케이크 내용은 채팅으로 가게와 정해요.",
    "- 예약 연락을 위해 가입한 이름과 휴대폰 번호가 가게에 전달돼요.",
  );
}
