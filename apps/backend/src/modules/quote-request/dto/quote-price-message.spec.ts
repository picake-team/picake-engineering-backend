import { describe, expect, it } from "vitest";
import { BadRequestException, ValidationPipe } from "@nestjs/common";

import { QUOTE_ERROR_MESSAGES } from "@apps/backend/modules/quote-request/constants/quote.constants";
import { QuoteInputDto } from "./quote.dto";

/** main.ts 전역 입력 검사와 같은 설정 */
const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });

async function messagesFor(body: unknown): Promise<string[]> {
  try {
    await pipe.transform(body, { type: "body", metatype: QuoteInputDto });
    return [];
  } catch (error) {
    return ((error as BadRequestException).getResponse() as { message: string[] }).message;
  }
}

/** 견적 금액이 범위를 벗어나면 영어 기본 글 대신 한국어(12-23 — 0을 더 눌러 1,000만 원을 넘긴 경우 "일시적인 오류"만 보였다) */
describe("견적 금액 문구", () => {
  it("1,000만 원을 넘으면 한국어", async () => {
    expect(await messagesFor({ unitPrice: 58_000_000 })).toContain(
      QUOTE_ERROR_MESSAGES.PRICE_INVALID,
    );
  });

  it("1,000원 아래도 같은 한국어", async () => {
    expect(await messagesFor({ unitPrice: 500 })).toContain(QUOTE_ERROR_MESSAGES.PRICE_INVALID);
  });
});
