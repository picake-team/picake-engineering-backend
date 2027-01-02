import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { z } from "zod";
import { PrismaService } from "@apps/backend/infra/database/prisma.service";
import {
  QuoteRequestCloseReason,
  QuoteRequestEntry,
  QuoteRequestStatus,
} from "@apps/backend/infra/database/prisma/generated/client";
import { userPage } from "@apps/backend/modules/ai-connect/constants/ai-connect.constants";
import { AI_EFFECT, defineAiTool } from "@apps/backend/modules/ai-connect/mcp/ai-tool";
import {
  customerText,
  lines,
  pageText,
  shopText,
  timeText,
  toDto,
  won,
} from "@apps/backend/modules/ai-connect/mcp/ai-text.util";
import {
  AGREED_TOTAL,
  kstToIso,
  PICKUP_AT,
  quoteBookingNotes,
  USER_AGREED,
} from "@apps/backend/modules/ai-connect/mcp/consumer/booking-input.util";
import { DesignPhotoService } from "@apps/backend/modules/ai-connect/mcp/consumer/design-photo.service";
import { repeatKey } from "@apps/backend/modules/ai-connect/mcp/repeat-key.util";
import {
  ChooseQuoteDto,
  type ConsumerQuoteDto,
  type ConsumerQuoteSectionDto,
  ReserveQuoteDto,
} from "@apps/backend/modules/quote-request/dto/quote.dto";
import {
  CreateQuoteRequestDto,
  QuotePhotoDetailDto,
  type QuoteRequestDetailDto,
  type QuoteRequestListItemDto,
} from "@apps/backend/modules/quote-request/dto/quote-request.dto";
import { QuoteReservationService } from "@apps/backend/modules/quote-request/services/quote-reservation.service";
import { QuoteRequestReadService } from "@apps/backend/modules/quote-request/services/quote-request-read.service";
import { QuoteRequestWriteService } from "@apps/backend/modules/quote-request/services/quote-request-write.service";
import { QuoteService } from "@apps/backend/modules/quote-request/services/quote.service";
import { refundCancellationPolicyFromDb } from "@apps/backend/modules/store/utils/store-refund-cancellation-policy.util";

const PAGE_SIZE = 20;
const REQUEST_ID = z.string().describe("Request id from list_my_quote_requests.");
const QUOTE_ID = z.string().describe("Quote id from get_my_quote_request.");

const CLOSE_REASONS: Record<QuoteRequestCloseReason, string> = {
  EXPIRED: "견적 마감이 지남",
  CONSUMER: "내가 닫음",
  ADMIN: "픽케이크가 마감함",
};

/** 손님의 견적 요청: 보내고, 받은 견적을 보고, 고르고, 예약하기 */
@Injectable()
export class ConsumerQuoteTools {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reader: QuoteRequestReadService,
    private readonly writer: QuoteRequestWriteService,
    private readonly quotes: QuoteService,
    private readonly reservations: QuoteReservationService,
    private readonly designPhotos: DesignPhotoService,
    private readonly config: ConfigService,
  ) {}

  tools() {
    return [
      defineAiTool({
        name: "list_my_quote_requests",
        title: "내 견적 요청",
        description:
          "Quote requests the signed-in user sent on Picake(픽케이크) and how many quotes each one got.",
        input: {
          past: z.boolean().optional().describe("true: requests that are over."),
          page: z.number().int().min(1).optional(),
        },
        effect: AI_EFFECT.READ,
        run: async ({ past, page = 1 }, user) => {
          const { data, meta } = await this.reader.listForConsumer(user.sub, {
            tab: past ? "PAST" : "ONGOING",
            page,
            limit: PAGE_SIZE,
          });
          const counts = await this.quotes.unseenCounts(
            user.sub,
            data.map((request) => request.id),
          );
          return lines(
            `${past ? "지난" : "진행 중인"} 견적 요청 ${meta.totalItems}건${pageText(meta)}`,
            ...data.map((request) => {
              const { total = 0, unseen = 0 } = counts.get(request.id) ?? {};
              return [
                `- ${request.summary.cake} ${request.quantity}개`,
                request.summary.pickup,
                stateText(request),
                `견적 ${total}개${unseen > 0 ? `(새 견적 ${unseen}개)` : ""}`,
                `(${request.id})`,
              ].join(" · ");
            }),
          );
        },
      }),

      defineAiTool({
        name: "get_my_quote_request",
        title: "받은 견적 보기",
        description:
          "One quote request and the quotes shops sent for it: price, how close to the wanted design, the shop's message. Also tells what can be done next: choose_quote, then book_with_quote.",
        input: { request_id: REQUEST_ID },
        effect: AI_EFFECT.READ,
        run: async ({ request_id }, user) => ({
          text: await this.describe(user.sub, request_id),
          targetId: request_id,
        }),
      }),

      defineAiTool({
        name: "send_quote_request",
        title: "견적 요청 보내기",
        description:
          "Sends the request that web-user's /mcp read from a filled quote request link.",
        input: {
          body: z.record(z.string(), z.unknown()),
          photos: z
            .array(
              z.union([
                z.strictObject({ design_id: z.string(), file: z.string() }),
                z.strictObject({ url: z.string() }),
              ]),
            )
            .max(3),
        },
        effect: AI_EFFECT.SEND,
        isShownByWeb: true,
        run: async ({ body, photos }, user) => {
          const dto = await toDto(CreateQuoteRequestDto, {
            ...(body as unknown as CreateQuoteRequestDto),
            photoUrls: photos.map((photo) => ("url" in photo ? photo.url : photo.file)),
            photoDetails: photos.map(
              (photo): QuotePhotoDetailDto => ({
                designId: "design_id" in photo ? photo.design_id : null,
                parts: ["ALL"],
              }),
            ),
            entry: QuoteRequestEntry.AI,
            clientRequestId: repeatKey("quote", JSON.stringify([body, photos])),
          });
          // 디자인 사진은 요청서에 틀린 것이 없을 때만 옮긴다
          for (const [i, photo] of photos.entries()) {
            if ("file" in photo) dto.photoUrls![i] = await this.designPhotos.copy(photo.file);
          }
          const { id, deadlineAt } = await this.writer.createForConsumer(user.sub, dto);
          return {
            text: lines(
              `견적 요청을 보냈어요. 가게가 금액을 보내면 알림으로 알려 드려요(마감 ${timeText(deadlineAt)}).`,
              "",
              await this.describe(user.sub, id),
            ),
            targetId: id,
          };
        },
      }),

      defineAiTool({
        name: "choose_quote",
        title: "견적 고르기",
        description:
          "Choose one shop's quote. The shop is told, a chat with it opens, and the other shops stop waiting. Not a booking yet: book_with_quote comes next. Another quote can still be chosen for a while, as the result says.",
        input: { request_id: REQUEST_ID, quote_id: QUOTE_ID, agreed_total: AGREED_TOTAL },
        effect: AI_EFFECT.CHANGE_AND_SEND,
        run: async ({ request_id, quote_id, agreed_total }, user) => {
          const dto = await toDto(ChooseQuoteDto, {
            quoteId: quote_id,
            expectedTotal: agreed_total,
          });
          await this.quotes.choose(user.sub, request_id, dto.quoteId, dto.expectedTotal);
          return {
            text: lines("이 견적을 골랐어요.", "", await this.describe(user.sub, request_id)),
            targetId: request_id,
          };
        },
      }),

      defineAiTool({
        name: "book_with_quote",
        title: "고른 견적으로 예약신청 보내기",
        description:
          "Send a booking request to the chosen shop at the quoted price. The shop confirms it, then the user pays the shop by bank transfer. First show the user the pickup time, the total and every line under '예약 전에 알려 드릴 것' from get_my_quote_request.",
        input: {
          request_id: REQUEST_ID,
          quote_id: QUOTE_ID,
          pickup_at: PICKUP_AT,
          agreed_total: AGREED_TOTAL,
          user_agreed: USER_AGREED,
        },
        effect: AI_EFFECT.SEND,
        run: async ({ request_id, quote_id, pickup_at, agreed_total }, user) => {
          const dto = await toDto(ReserveQuoteDto, {
            quoteId: quote_id,
            pickupDate: kstToIso(pickup_at),
            expectedTotal: agreed_total,
          });
          const { orderId } = await this.reservations.reserve(user.sub, request_id, dto);
          return {
            text: lines(
              `가게에 예약신청을 보냈어요: ${timeText(dto.pickupDate)} 픽업, ${won(agreed_total)}`,
              "- 다음: 가게가 예약을 확인하면 입금할 계좌를 알림으로 알려 드려요.",
              `- 예약 화면: ${userPage(this.config, `/order/${orderId}`)}`,
              `- 예약 번호(get_my_booking): ${orderId}`,
            ),
            targetId: orderId,
          };
        },
      }),

      defineAiTool({
        name: "close_my_quote_request",
        title: "견적 요청 닫기",
        description:
          "Stop a quote request that is still collecting quotes. Cannot be undone; quotes already received can no longer be chosen.",
        input: { request_id: REQUEST_ID },
        effect: AI_EFFECT.CHANGE,
        run: async ({ request_id }, user) => {
          await this.writer.closeForConsumer(user.sub, request_id);
          return { text: "견적 요청을 닫았어요.", targetId: request_id };
        },
      }),
    ];
  }

  private async describe(consumerId: string, requestId: string): Promise<string> {
    const request = await this.reader.getForConsumer(consumerId, requestId);
    const section = await this.quotes.consumerSection(consumerId, requestId);
    return lines(
      `## 견적 요청 (${request.id})`,
      `- 상태: ${stateText(request)}`,
      `- 픽업: ${request.summary.pickup}`,
      `- 케이크: ${request.summary.cake}, ${request.quantity}개`,
      request.sizeText && `- 직접 적은 크기: ${customerText(request.sizeText)}`,
      `- 예산: ${request.summary.budget}`,
      `- 물어본 곳: ${askedText(request)}`,
      request.description && `- 설명: ${customerText(request.description)}`,
      request.requestNote && `- 요청 사항: ${customerText(request.requestNote)}`,
      request.photoUrls.length > 0 && `- 참고 사진 ${request.photoUrls.length}장`,
      `- 견적 마감: ${timeText(request.deadlineAt)}`,
      "",
      await this.describeQuotes(section),
      `- 화면(사진·가게 연락처): ${userPage(this.config, `/quote/${request.id}`)}`,
    );
  }

  private async describeQuotes(section: ConsumerQuoteSectionDto): Promise<string> {
    const { quotes, declined, askedCount, canReserve, rechooseUntil, reservationOrderId } = section;
    const chosen = quotes.find((quote) => quote.chosen);
    return lines(
      `### 받은 견적 ${quotes.length}개 (물어본 가게 ${askedCount}곳)`,
      ...quotes.map(quoteLine),
      declined.length > 0 &&
        `- 이번 요청은 어렵다고 답한 가게: ${declined.map((target) => target.storeName).join(", ")}`,
      rechooseUntil && `- ${timeText(rechooseUntil)}까지 다른 견적으로 바꿀 수 있어요.`,
      reservationOrderId && `- 이 견적으로 예약했어요(get_my_booking): ${reservationOrderId}`,
      chosen &&
        !chosen.isPicakeStore &&
        "- 고른 가게는 픽케이크에 입점하지 않아 예약은 채팅으로 정해요(send_message_to_shop).",
      canReserve && chosen?.storeId
        ? `- 이제 book_with_quote로 예약신청을 보낼 수 있어요.\n${quoteBookingNotes(await this.refundPolicy(chosen.storeId))}`
        : null,
    );
  }

  private async refundPolicy(storeId: string) {
    const store = await this.prisma.store.findUnique({
      where: { id: storeId },
      select: { refundCancellationPolicy: true },
    });
    return refundCancellationPolicyFromDb(store?.refundCancellationPolicy);
  }
}

/** 손님 화면의 카드와 같은 말 */
function stateText({ status, closeReason }: QuoteRequestListItemDto): string {
  if (status === QuoteRequestStatus.OPEN) return "물어보는 중";
  if (status === QuoteRequestStatus.CONNECTED) return "가게 연결";
  return closeReason ? `마감(${CLOSE_REASONS[closeReason]})` : "마감";
}

function askedText({ summary, stores, onlyDesignatedStores }: QuoteRequestDetailDto): string {
  const names = stores.map((store) => store.name).join(", ");
  if (onlyDesignatedStores) return `${names}에만`;
  return [summary.area, names].filter(Boolean).join(" · ");
}

function quoteLine(quote: ConsumerQuoteDto): string {
  return [
    `- ${quote.storeName}${quote.storeId ? ` (shop ${quote.storeId})` : ""}`,
    `1개 ${won(quote.unitPrice)}, ${quote.quantity}개 합계 ${won(quote.total)}`,
    quote.similarityLabel,
    quote.priceMayVary && "디자인을 정하면서 값이 바뀔 수 있음",
    quote.memo && `가게가 남긴 말: ${shopText(quote.memo)}`,
    quote.photoUrls.length > 0 && `가게 사진 ${quote.photoUrls.length}장`,
    quote.threadId && `채팅 ${quote.threadId}`,
    quote.chosen
      ? "고른 견적"
      : quote.canChoose
        ? "고를 수 있음"
        : quote.storeNotOrderable
          ? "지금 주문을 받지 않는 가게"
          : "고를 수 없음",
    `(quote ${quote.id})`,
  ]
    .filter(Boolean)
    .join(" · ");
}
