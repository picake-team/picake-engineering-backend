import { BadRequestException } from "@nestjs/common";
import {
  customerText,
  shopText,
  timeText,
} from "@apps/backend/modules/ai-connect/mcp/ai-text.util";
import { CHAT_ERROR_MESSAGES } from "@apps/backend/modules/chat/constants/chat.constants";
import type { ChatMessageDto } from "@apps/backend/modules/chat/dto/chat.dto";

const SENDERS = {
  CONSUMER: { name: "손님", write: customerText },
  SHOP: { name: "가게", write: shopText },
  SYSTEM: { name: "안내", write: (text: string) => text },
};

/** 대화 한 줄. 사진은 주소 대신 몇 장인지만 */
export function messageLine(message: ChatMessageDto): string {
  const { sender, text, card, imageUrls, hidden, createdAt } = message;
  const { name, write } = SENDERS[sender];
  const body = hidden
    ? "(운영자가 가린 글)"
    : [
        text && write(text),
        // 주문·상품 카드의 이름에도 사람이 적은 글이 들어 있다
        card && `[${write([card.title, card.subtitle].filter(Boolean).join(" · "))}]`,
        imageUrls.length > 0 && `사진 ${imageUrls.length}장`,
      ]
        .filter(Boolean)
        .join(" ");
  return `- ${timeText(createdAt)} ${name}: ${body}`;
}

/** 채팅 이용 규칙은 사람이 화면에서 동의한다. 아직이면 어디서 하는지 같이 알려 준다 */
export async function sendChat<T>(page: string, send: () => Promise<T>): Promise<T> {
  try {
    return await send();
  } catch (error) {
    if (
      error instanceof BadRequestException &&
      error.message === CHAT_ERROR_MESSAGES.RULES_NOT_AGREED
    ) {
      throw new BadRequestException(`${error.message} 동의하는 곳: ${page}`);
    }
    throw error;
  }
}
