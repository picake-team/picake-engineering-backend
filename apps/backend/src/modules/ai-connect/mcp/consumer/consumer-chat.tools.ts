import { BadRequestException, Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { z } from "zod";
import { PrismaService } from "@apps/backend/infra/database/prisma.service";
import { userPage } from "@apps/backend/modules/ai-connect/constants/ai-connect.constants";
import { AI_EFFECT, defineAiTool } from "@apps/backend/modules/ai-connect/mcp/ai-tool";
import {
  customerText,
  lines,
  shopText,
  timeText,
  toDto,
} from "@apps/backend/modules/ai-connect/mcp/ai-text.util";
import { messageLine, sendChat } from "@apps/backend/modules/ai-connect/mcp/chat-text.util";
import { orderIdOf } from "@apps/backend/modules/ai-connect/mcp/order-id.util";
import { repeatKey } from "@apps/backend/modules/ai-connect/mcp/repeat-key.util";
import { CHAT_LIMITS } from "@apps/backend/modules/chat/constants/chat.constants";
import {
  ChatSendDto,
  type ChatThreadDto,
  ConsumerStartChatDto,
} from "@apps/backend/modules/chat/dto/chat.dto";
import { ChatService } from "@apps/backend/modules/chat/services/chat.service";

/** 손님이 가게와 주고받는 채팅 */
@Injectable()
export class ConsumerChatTools {
  constructor(
    private readonly prisma: PrismaService,
    private readonly chat: ChatService,
    private readonly config: ConfigService,
  ) {}

  tools() {
    return [
      defineAiTool({
        name: "list_my_chats",
        title: "내 채팅",
        description:
          "The signed-in user's chats with cake shops on Picake(픽케이크), newest first.",
        input: {
          before: z.iso.datetime().optional().describe("For the next page: the value shown."),
        },
        effect: AI_EFFECT.READ,
        run: async ({ before }, user) => {
          const { threads, nextCursor } = await this.chat.listForConsumer(user.sub, {
            cursor: before,
          });
          return lines(
            threads.length === 0 && "채팅이 없어요.",
            ...threads.map(chatLine),
            nextCursor && `더 보기: before=${nextCursor}`,
          );
        },
      }),

      defineAiTool({
        name: "read_my_chat",
        title: "채팅 읽기",
        description:
          "The latest messages of one Picake(픽케이크) chat with a shop. Does not mark it as read.",
        input: { chat_id: z.string().describe("Chat id from list_my_chats.") },
        effect: AI_EFFECT.READ,
        run: async ({ chat_id }, user) => {
          const { messages, thread } = await this.chat.messagesForConsumer(user.sub, chat_id, {
            markRead: false,
          });
          return {
            text: lines(
              `${thread.title} 채팅`,
              ...messages.map(messageLine),
              !thread.write.ok && `지금은 보낼 수 없어요: ${thread.write.message ?? ""}`,
              `화면(사진·가려진 번호): ${this.page(`/chat/${chat_id}`)}`,
            ),
            targetId: chat_id,
          };
        },
      }),

      defineAiTool({
        name: "send_message_to_shop",
        title: "가게에 채팅 보내기",
        description:
          "Send a Picake(픽케이크) chat message to a cake shop as the signed-in user. Cannot be undone. Use chat_id for a chat that exists, or shop_id to start one; booking_id or cake_id attaches what the message is about. Show the user the exact text and get a yes before sending.",
        input: {
          chat_id: z.string().optional(),
          shop_id: z.string().optional(),
          booking_id: z.string().optional().describe("With shop_id: the booking this is about."),
          cake_id: z.string().optional().describe("With shop_id: the cake this is about."),
          text: z.string().min(1).max(CHAT_LIMITS.TEXT_MAX),
        },
        effect: AI_EFFECT.SEND,
        run: async ({ chat_id, shop_id, booking_id, cake_id, text }, user) => {
          const to = chat_id ?? shop_id;
          if (!to || (chat_id && shop_id)) {
            throw new BadRequestException("chat_id와 shop_id 중 하나만 적어 주세요.");
          }
          const message = { clientId: repeatKey(user.sub, to, text), text };
          const page = this.page(chat_id ? `/chat/${chat_id}` : `/chat/store/${shop_id}`);
          const { threadId } = await sendChat(page, async () =>
            chat_id
              ? this.chat.sendForConsumer(user.sub, chat_id, await toDto(ChatSendDto, message))
              : this.chat.startForConsumer(
                  user.sub,
                  await toDto(ConsumerStartChatDto, {
                    ...message,
                    storeId: to,
                    orderId:
                      booking_id &&
                      (await orderIdOf(this.prisma, booking_id, { consumerId: user.sub })),
                    productId: cake_id,
                  }),
                ),
          );
          return {
            text: `가게에 보냈어요: ${customerText(text)}\n채팅: ${threadId}`,
            targetId: threadId,
          };
        },
      }),
    ];
  }

  private page(path: string): string {
    return userPage(this.config, path);
  }
}

const chatLine = (thread: ChatThreadDto): string =>
  [
    `- ${thread.title} (${thread.id})`,
    thread.lastMessageAt && timeText(thread.lastMessageAt),
    thread.lastMessagePreview && shopText(thread.lastMessagePreview),
    thread.unread && "안 읽음",
  ]
    .filter(Boolean)
    .join(" · ");
