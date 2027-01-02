import "reflect-metadata";
import { BadRequestException, ValidationPipe } from "@nestjs/common";
import { describe, expect, it } from "vitest";

import { STORE_REFUND_POLICY_TEXT_MAX_LENGTH } from "@apps/backend/modules/store/constants/store.constants";
import { RefundCancellationPolicyDto } from "@apps/backend/modules/store/dto/store-refund-cancellation-policy.dto";
import {
  refundCancellationPolicyFromDb,
  sanitizeRefundCancellationPolicyForDb,
} from "@apps/backend/modules/store/utils/store-refund-cancellation-policy.util";

const RULES = [
  { daysBeforePickup: 3, refundDescription: "이날까지 취소하면 전액 환불" },
  { daysBeforePickup: 0, refundDescription: "당일 취소는 환불이 어려워요" },
];
const TEXT = "픽업 7일 전까지 취소하면 전액 환불\n3일 전부터는 재료를 준비해 환불이 어려워요";

/** 실제 앱과 같은 검사(전역 ValidationPipe) */
const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });
const receive = (body: unknown): Promise<RefundCancellationPolicyDto> =>
  pipe.transform(body, { type: "body", metatype: RefundCancellationPolicyDto });
const messagesOf = (body: unknown) =>
  receive(body).then(
    () => [] as string[],
    (error: BadRequestException) => (error.getResponse() as { message: string[] }).message,
  );

describe("환불·취소 규정 꺼내기", () => {
  it("줄로 정한 규정은 그대로 준다 — 글 칸이 생긴 뒤에도 응답에 새 칸이 붙지 않는다", () => {
    expect(refundCancellationPolicyFromDb({ rules: RULES })).toEqual({ rules: RULES });
    expect("text" in refundCancellationPolicyFromDb({ rules: RULES })).toBe(false);
  });

  it("직접 적은 글은 글과 빈 줄로 준다", () => {
    expect(refundCancellationPolicyFromDb({ rules: [], text: TEXT })).toEqual({
      rules: [],
      text: TEXT,
    });
  });

  it("글이 비었으면 줄을 본다", () => {
    for (const text of ["", "   ", null, 3]) {
      expect(refundCancellationPolicyFromDb({ rules: RULES, text })).toEqual({ rules: RULES });
    }
  });

  it("아직 안 정한 가게(기본값)·예전 모양·모르는 값도 전과 같다", () => {
    const blank = { rules: [{ daysBeforePickup: 0, refundDescription: "" }] };
    expect(refundCancellationPolicyFromDb(blank)).toEqual(blank);
    expect(refundCancellationPolicyFromDb({ rules: [] })).toEqual(blank);
    expect(refundCancellationPolicyFromDb(null)).toEqual(blank);
    expect(
      refundCancellationPolicyFromDb({ daysBeforePickup: 2, refundDescription: " 전액 환불 " }),
    ).toEqual({ rules: [{ daysBeforePickup: 2, refundDescription: "전액 환불" }] });
  });
});

describe("환불·취소 규정 받기", () => {
  it("줄만 보내는 지금 화면의 요청을 그대로 받는다", async () => {
    const dto = await receive({ rules: RULES });
    expect(sanitizeRefundCancellationPolicyForDb(dto)).toEqual({ rules: RULES });
  });

  it("글만 보내도 받고, 줄바꿈은 그대로 두고 앞뒤 빈칸만 지운다", async () => {
    const saved = { rules: [], text: TEXT };
    for (const body of [
      { rules: [], text: TEXT },
      { text: TEXT },
      { rules: [], text: `\n  ${TEXT.replaceAll("\n", "\r\n")}  \n` },
    ]) {
      expect(sanitizeRefundCancellationPolicyForDb(await receive(body))).toEqual(saved);
    }
  });

  it("둘 다 오면 글이 규정이다", async () => {
    const dto = await receive({ rules: RULES, text: TEXT });
    expect(sanitizeRefundCancellationPolicyForDb(dto)).toEqual({ rules: [], text: TEXT });
  });

  it("글이 빈칸뿐이면 줄로 본다", async () => {
    const dto = await receive({ rules: RULES, text: "  \n " });
    expect(sanitizeRefundCancellationPolicyForDb(dto)).toEqual({ rules: RULES });
  });

  it("줄도 글도 없으면 막는다", async () => {
    for (const body of [{}, { rules: [] }, { rules: [], text: " " }, { text: null }]) {
      expect(await messagesOf(body)).not.toHaveLength(0);
    }
    expect(() => sanitizeRefundCancellationPolicyForDb({ rules: [], text: " " })).toThrow(
      BadRequestException,
    );
  });

  it("글은 1,000자까지, 글자만 받는다", async () => {
    const max = STORE_REFUND_POLICY_TEXT_MAX_LENGTH;
    expect(await messagesOf({ rules: [], text: "가".repeat(max) })).toEqual([]);
    expect(await messagesOf({ rules: [], text: "가".repeat(max + 1) })).toEqual([
      "환불·취소 규정은 1,000자 이하로 입력해 주세요.",
    ]);
    expect(await messagesOf({ rules: [], text: 3 })).not.toHaveLength(0);
    expect(() =>
      sanitizeRefundCancellationPolicyForDb({ rules: [], text: "가".repeat(max + 1) }),
    ).toThrow(BadRequestException);
  });

  it("줄의 검사는 전과 같다", async () => {
    expect(
      await messagesOf({ rules: [{ daysBeforePickup: 1, refundDescription: "" }] }),
    ).toHaveLength(1);
    expect(
      await messagesOf({ rules: [{ daysBeforePickup: -1, refundDescription: "전액 환불" }] }),
    ).toHaveLength(1);
    expect(
      await messagesOf({
        rules: Array.from({ length: 31 }, () => ({
          daysBeforePickup: 1,
          refundDescription: "환불",
        })),
      }),
    ).toEqual(["환불·취소 규칙은 최대 30개까지 입력할 수 있습니다."]);
    expect(await messagesOf({ rules: RULES, memo: "모르는 칸" })).toHaveLength(1);
  });
});
