import { describe, expect, it } from "vitest";
import { BadRequestException } from "@nestjs/common";

import { createGlobalPipes } from "@apps/backend/common/config/global-pipes.config";
import {
  ORDER_ERROR_MESSAGES,
  OrderStatus,
} from "@apps/backend/modules/order/constants/order.constants";
import { UpdateOrderStatusRequestDto } from "./order-seller-action.dto";

const meta = { type: "body" as const, metatype: UpdateOrderStatusRequestDto };
/** main.ts와 같은 파이프를 차례로 */
async function read(body: unknown): Promise<UpdateOrderStatusRequestDto> {
  let value = body;
  for (const pipe of createGlobalPipes()) value = await pipe.transform(value, meta);
  return value as UpdateOrderStatusRequestDto;
}
async function messagesFor(body: unknown): Promise<string[]> {
  try {
    await read(body);
    return [];
  } catch (error) {
    return ((error as BadRequestException).getResponse() as { message: string[] }).message;
  }
}
const confirm = { orderStatus: OrderStatus.PAYMENT_PENDING };

describe("예약 확인 요청의 추가 금액 칸(기획 F-26)", () => {
  it("지금 앱처럼 아무것도 보내지 않아도 그대로 받는다", async () => {
    expect(await messagesFor(confirm)).toEqual([]);
  });

  it("금액은 0~100만 원 정수만, 넘으면 한국어로 알린다", async () => {
    for (const ok of [0, 1, 8000, 1_000_000]) {
      expect(await messagesFor({ ...confirm, extraPrice: ok }), String(ok)).toEqual([]);
    }
    for (const bad of [-1000, 1_000_001, 8000.5, "8000", "팔천원"]) {
      const messages = await messagesFor({ ...confirm, extraPrice: bad });
      expect(new Set(messages), String(bad)).toEqual(
        new Set([ORDER_ERROR_MESSAGES.EXTRA_PRICE_INVALID]),
      );
    }
  });

  it("내용은 줄바꿈 없는 한 줄로 다듬고 50자까지", async () => {
    const dto = await read({
      ...confirm,
      extraPrice: 8000,
      extraPriceReason: "  꽃 추가\n(장미  다섯 송이) ",
    });
    expect(dto.extraPriceReason).toBe("꽃 추가 (장미 다섯 송이)");
    expect(await messagesFor({ ...confirm, extraPriceReason: "가".repeat(50) })).toEqual([]);
    expect(await messagesFor({ ...confirm, extraPriceReason: "가".repeat(51) })).toEqual([
      ORDER_ERROR_MESSAGES.EXTRA_PRICE_REASON_TOO_LONG,
    ]);
  });

  it("본 시각은 서버가 준 모양 그대로 받는다", async () => {
    expect(
      await messagesFor({ ...confirm, expectedUpdatedAt: "2027-01-02T12:34:56.789Z" }),
    ).toEqual([]);
    expect(await messagesFor({ ...confirm, expectedUpdatedAt: "방금" })).not.toEqual([]);
  });
});
