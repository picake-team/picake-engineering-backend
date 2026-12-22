import { describe, expect, it } from "vitest";
import { BadRequestException, ValidationPipe } from "@nestjs/common";

import { CUSTOM_OPTION_LIMITS } from "@apps/backend/modules/product/constants/product.constants";
import { CreateProductRequestDto } from "./product-create.dto";
import { UpdateProductRequestDto } from "./product-update.dto";

/** main.ts 전역 입력 검사와 같은 설정 */
const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });

async function messagesFor(metatype: unknown, body: unknown): Promise<string[]> {
  try {
    await pipe.transform(body, { type: "body", metatype: metatype as never });
    return [];
  } catch (error) {
    return ((error as BadRequestException).getResponse() as { message: string[] }).message;
  }
}

const option = (choiceCount: number) => ({
  type: "SINGLE_SELECT",
  name: "맛",
  required: false,
  visible: "ENABLE",
  choices: Array.from({ length: choiceCount }, (_, i) => ({
    label: `맛 ${i + 1}`,
    price: 0,
    visible: "ENABLE",
  })),
});

/** 사장님 화면 버튼을 거치지 않은 옵션(네이버 가져오기·AI 초안)도 한도를 넘으면 한국어로 알린다(12-23) */
describe("추가 옵션 한도 문구", () => {
  it("옵션값이 20개를 넘으면 한국어", async () => {
    const messages = await messagesFor(CreateProductRequestDto, {
      customOptions: [option(CUSTOM_OPTION_LIMITS.MAX_CHOICES + 1)],
    });
    expect(messages).toContain("customOptions.0.옵션값은 20개까지 넣을 수 있어요.");
  });

  it("추가 옵션이 10개를 넘으면 한국어(등록·수정 모두)", async () => {
    const body = {
      customOptions: Array.from({ length: CUSTOM_OPTION_LIMITS.MAX_OPTIONS + 1 }, () => option(1)),
    };
    expect(await messagesFor(CreateProductRequestDto, body)).toContain(
      "추가 옵션은 최대 10개까지 등록할 수 있어요.",
    );
    expect(await messagesFor(UpdateProductRequestDto, body)).toContain(
      "추가 옵션은 최대 10개까지 등록할 수 있어요.",
    );
  });
});
