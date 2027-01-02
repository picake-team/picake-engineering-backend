import { BadRequestException, Injectable } from "@nestjs/common";
import { z } from "zod";
import {
  QuoteDeclineReason,
  QuoteSimilarity,
} from "@apps/backend/infra/database/prisma/generated/client";
import { AI_EFFECT, defineAiTool } from "@apps/backend/modules/ai-connect/mcp/ai-tool";
import {
  customerText,
  lines,
  timeText,
  toDto,
  won,
} from "@apps/backend/modules/ai-connect/mcp/ai-text.util";
import { messageLine, sendChat } from "@apps/backend/modules/ai-connect/mcp/chat-text.util";
import { repeatKey } from "@apps/backend/modules/ai-connect/mcp/repeat-key.util";
import {
  SellerShopService,
  STORE_ID,
} from "@apps/backend/modules/ai-connect/mcp/seller/seller-shop.service";
import { CHAT_LIMITS } from "@apps/backend/modules/chat/constants/chat.constants";
import { ChatSendDto } from "@apps/backend/modules/chat/dto/chat.dto";
import { ChatService } from "@apps/backend/modules/chat/services/chat.service";
import {
  QUOTE_DECLINE_REASON_LABELS,
  QUOTE_LIMITS,
  QUOTE_SIMILARITY_LABELS,
} from "@apps/backend/modules/quote-request/constants/quote.constants";
import {
  QuoteInputDto,
  type QuoteRequestForShopDto,
  type QuoteTargetState,
} from "@apps/backend/modules/quote-request/dto/quote.dto";
import { QuoteService } from "@apps/backend/modules/quote-request/services/quote.service";

const REQUEST_ID = z.string().describe("Request id from list_quote_requests.");

const QUOTE_STATES: Record<QuoteTargetState, string> = {
  OPEN: "답을 기다림",
  SENT: "견적 보냄",
  DECLINED: "어렵다고 답함",
  CHOSEN_ME: "손님이 우리 가게를 고름",
  CHOSEN_OTHER: "손님이 다른 가게를 고름",
  CLOSED: "끝난 요청",
  FULL: "견적이 다 모임",
};

/** 견적 요청과 채팅(손님과 주고받는 것) */
@Injectable()
export class SellerTalkTools {
  constructor(
    private readonly quotes: QuoteService,
    private readonly chat: ChatService,
    private readonly shop: SellerShopService,
  ) {}

  tools() {
    return [
      defineAiTool({
        name: "list_quote_requests",
        title: "답할 견적 요청",
        description:
          "Quote requests from customers that the shop has not answered yet, soonest deadline first. Answer with send_quote or decline_quote_request.",
        input: STORE_ID,
        effect: AI_EFFECT.READ,
        run: async ({ store_id }, user) => {
          const store = await this.shop.pick(user, store_id);
          const ids = await this.chat.openQuoteRequestIds(store.id);
          const requests = await Promise.all(
            ids.slice(0, 10).map((id) => this.quotes.sellerView(user.sub, store.id, id)),
          );
          return lines(
            `답할 견적 요청 ${ids.length}건`,
            ...requests.map((request) => describeRequest(request)),
          );
        },
      }),

      defineAiTool({
        name: "get_quote_request",
        title: "견적 요청 자세히",
        description: "One quote request and the quote the shop sent, with its current state.",
        input: { ...STORE_ID, request_id: REQUEST_ID },
        effect: AI_EFFECT.READ,
        run: async ({ store_id, request_id }, user) => {
          const store = await this.shop.pick(user, store_id);
          const request = await this.quotes.sellerView(user.sub, store.id, request_id);
          return { text: describeRequest(request), targetId: request_id };
        },
      }),

      defineAiTool({
        name: "send_quote",
        title: "견적 보내기",
        description:
          "Answer a quote request with a price; the customer is notified at once. Sending again before the customer chooses replaces the earlier quote. The owner decides the price: never make one up.",
        input: {
          ...STORE_ID,
          request_id: REQUEST_ID,
          price: z
            .number()
            .int()
            .min(QUOTE_LIMITS.UNIT_PRICE_MIN)
            .max(QUOTE_LIMITS.UNIT_PRICE_MAX)
            .describe("Price in won for ONE cake, even if the customer wants several."),
          similarity: z.enum(QuoteSimilarity).describe(
            Object.entries(QUOTE_SIMILARITY_LABELS)
              .map(([key, { label, detail }]) => `${key} ${label}: ${detail}`)
              .join(" / "),
          ),
          price_may_change: z
            .boolean()
            .optional()
            .describe("true if the price may change once the design is settled."),
          memo: z
            .string()
            .max(QUOTE_LIMITS.MEMO_MAX_LENGTH)
            .optional()
            .describe("Message the customer reads with the quote."),
        },
        effect: AI_EFFECT.CHANGE_AND_SEND,
        run: async (input, user) => {
          const store = await this.shop.pick(user, input.store_id);
          const before = await this.quotes.sellerView(user.sub, store.id, input.request_id);
          const dto = await toDto(QuoteInputDto, {
            unitPrice: input.price,
            similarity: input.similarity,
            priceMayVary: input.price_may_change,
            memo: input.memo,
            // 연락할 곳·사진은 전에 보낸 견적 그대로(처음이면 가게가 늘 쓰는 연락처)
            contacts: (before.quote?.contacts ?? before.prefillContacts).map(({ type, value }) => ({
              type,
              value,
            })),
            photoUrls: before.quote?.photoUrls,
          });
          const quote = await this.quotes.sellerSubmit(user.sub, store.id, input.request_id, dto);
          return {
            text: lines(
              `견적을 ${before.quote ? "고쳐 다시 " : ""}보냈어요: 1개 ${won(quote.unitPrice)}, ${quote.quantity}개 합계 ${won(quote.total)} · ${quote.similarityLabel}`,
              before.quote && `전에 보낸 견적: 1개 ${won(before.quote.unitPrice)}`,
            ),
            targetId: input.request_id,
          };
        },
      }),

      defineAiTool({
        name: "decline_quote_request",
        title: "견적 요청에 어렵다고 답하기",
        description:
          "Tell the customer the shop cannot take this request. The customer only learns that it is difficult, not the reason.",
        input: {
          ...STORE_ID,
          request_id: REQUEST_ID,
          reason: z.enum(QuoteDeclineReason).describe(
            Object.entries(QUOTE_DECLINE_REASON_LABELS)
              .map((entry) => entry.join(" "))
              .join(", "),
          ),
        },
        effect: AI_EFFECT.CHANGE_AND_SEND,
        run: async ({ store_id, request_id, reason }, user) => {
          const store = await this.shop.pick(user, store_id);
          await this.quotes.sellerDecline(user.sub, store.id, request_id, reason);
          return { text: "이번 요청은 어렵다고 답했어요.", targetId: request_id };
        },
      }),

      defineAiTool({
        name: "list_chats",
        title: "채팅 목록",
        description: "Chats with customers, newest first.",
        input: {
          ...STORE_ID,
          only_unanswered: z
            .boolean()
            .optional()
            .describe("Default true: only chats waiting for the shop's reply."),
          before: z.iso.datetime().optional().describe("For the next page: the value shown."),
        },
        effect: AI_EFFECT.READ,
        run: async ({ store_id, only_unanswered = true, before }, user) => {
          const store = await this.shop.pick(user, store_id);
          const { threads, nextCursor } = await this.chat.listForStore(user.sub, store.id, {
            filter: only_unanswered ? "reply" : "all",
            cursor: before,
          });
          return lines(
            threads.length === 0 && (only_unanswered ? "답할 채팅이 없어요." : "채팅이 없어요."),
            ...threads.map(
              (thread) =>
                `- ${customerText(thread.title)} (${thread.id}) · ${thread.lastMessageAt ? timeText(thread.lastMessageAt) : ""} · ${customerText(thread.lastMessagePreview ?? "")}${thread.needsReply ? " · 답 기다림" : ""}`,
            ),
            nextCursor && `더 보기: before=${nextCursor}`,
          );
        },
      }),

      defineAiTool({
        name: "read_chat",
        title: "채팅 읽기",
        description: "The latest messages of one chat. Does not mark it as read.",
        input: { ...STORE_ID, chat_id: z.string().describe("Chat id from list_chats.") },
        effect: AI_EFFECT.READ,
        run: async ({ store_id, chat_id }, user) => {
          const store = await this.shop.pick(user, store_id);
          const { messages, thread } = await this.chat.messagesForStore(
            user.sub,
            store.id,
            chat_id,
            { markRead: false },
          );
          return {
            text: lines(
              `${customerText(thread.title)} 채팅`,
              ...messages.map(messageLine),
              !thread.write.ok && `지금은 보낼 수 없어요: ${thread.write.message ?? ""}`,
              `화면: ${this.shop.url(`/stores/${store.id}/chats/${chat_id}`)}`,
            ),
            targetId: chat_id,
          };
        },
      }),

      defineAiTool({
        name: "send_chat_message",
        title: "채팅 보내기",
        description:
          "Send a chat message to a customer. Cannot be undone. Use chat_id, or order_id to write first to a customer with an upcoming pickup. Show the owner the exact text and get a yes before sending.",
        input: {
          ...STORE_ID,
          chat_id: z.string().optional(),
          order_id: z.string().optional(),
          text: z.string().min(1).max(CHAT_LIMITS.TEXT_MAX),
        },
        effect: AI_EFFECT.SEND,
        run: async ({ store_id, chat_id, order_id, text }, user) => {
          const orderId = order_id && (await this.shop.orderId(user, order_id));
          const to = chat_id ?? orderId;
          if (!to || (chat_id && orderId)) {
            throw new BadRequestException("chat_id와 order_id 중 하나만 적어 주세요.");
          }
          const store = await this.shop.pick(user, store_id);
          const dto = await toDto(ChatSendDto, { clientId: repeatKey(to, text), text });
          const page = this.shop.url(`/stores/${store.id}/chats/${chat_id ?? `order/${orderId}`}`);
          const { threadId } = await sendChat(page, () =>
            chat_id
              ? this.chat.sendForStore(user.sub, store.id, chat_id, dto)
              : this.chat.startFromOrderForStore(user.sub, store.id, to, dto),
          );
          return { text: `보냈어요: ${text}`, targetId: threadId };
        },
      }),
    ];
  }
}

function describeRequest(request: QuoteRequestForShopDto): string {
  const { quote, size } = request;
  return lines(
    `## 견적 요청 (${request.requestId})`,
    `- 상태: ${QUOTE_STATES[request.state]}`,
    `- 답 마감: ${request.deadline}`,
    `- 픽업: ${request.pickup}`,
    `- 케이크: ${customerText(request.cake)}, ${request.quantity}개`,
    request.product &&
      `- 보고 온 상품: ${request.product.name}${request.product.price ? ` (${won(request.product.price)}부터)` : ""}`,
    size.price !== null && `- 상품에 적힌 이 크기 값: ${won(size.price)}`,
    `- 예산: ${request.budget}`,
    request.area && `- 지역: ${customerText(request.area)}`,
    request.contentHidden
      ? "- 끝난 요청이라 손님 글과 사진은 볼 수 없어요."
      : lines(
          request.description && `- 설명: ${customerText(request.description)}`,
          request.requestNote && `- 요청 사항: ${customerText(request.requestNote)}`,
          request.photoUrls.length > 0 &&
            `- 참고 사진 ${request.photoUrls.length}장(사진은 채팅 화면에서 보고 값을 정해 주세요)`,
        ),
    quote &&
      `- 보낸 견적: 1개 ${won(quote.unitPrice)}, 합계 ${won(quote.total)} · ${quote.similarityLabel}${quote.memo ? ` · "${quote.memo}"` : ""}`,
    request.orderId && `- 이 견적으로 만든 예약: ${request.orderId}`,
  );
}
