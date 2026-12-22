import { describe, expect, it } from "vitest";
import { BadRequestException, ValidationPipe } from "@nestjs/common";

import {
  REVIEW_CONTENT_MAX_LENGTH,
  REVIEW_ERROR_MESSAGES,
} from "@apps/backend/modules/review/constants/review.constants";
import { CreateMyReviewRequestDto } from "./review-create.dto";

/** main.ts 전역 입력 검사와 같은 설정 */
const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });

async function messagesFor(body: unknown): Promise<string[]> {
  try {
    await pipe.transform(body, { type: "body", metatype: CreateMyReviewRequestDto });
    return [];
  } catch (error) {
    return ((error as BadRequestException).getResponse() as { message: string[] }).message;
  }
}

/** 후기 글이 2,000자를 넘으면 한국어(12-23 — 영어 기본 글이라 화면에 "일시적인 오류"만 보였다) */
describe("후기 글 길이 문구", () => {
  it("2,000자를 넘으면 한국어", async () => {
    const messages = await messagesFor({
      orderId: "order-1",
      rating: 5,
      content: "가".repeat(REVIEW_CONTENT_MAX_LENGTH + 1),
    });
    expect(messages).toContain(REVIEW_ERROR_MESSAGES.REVIEW_CONTENT_TOO_LONG);
  });

  it("2,000자까지는 글 길이로 막지 않는다", async () => {
    const messages = await messagesFor({
      orderId: "order-1",
      rating: 5,
      content: "가".repeat(REVIEW_CONTENT_MAX_LENGTH),
    });
    expect(messages).not.toContain(REVIEW_ERROR_MESSAGES.REVIEW_CONTENT_TOO_LONG);
  });
});
