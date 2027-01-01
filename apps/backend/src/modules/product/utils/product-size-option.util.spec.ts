import { BadRequestException } from "@nestjs/common";
import { describe, expect, it } from "vitest";

import {
  CakeSizeDisplayName,
  EnableStatus,
  PRODUCT_ERROR_MESSAGES,
} from "@apps/backend/modules/product/constants/product.constants";
import type { CreateCakeSizeOptionDto } from "@apps/backend/modules/product/dto/product-create.dto";

import {
  normalizeSizeOptionsForSave,
  parseSizeOptions,
  sizeOptionLabel,
} from "./product-size-option.util";

const { MINI, SIZE_1, SIZE_2, SIZE_3, DOSIRAK } = CakeSizeDisplayName;
const size = (overrides: Partial<CreateCakeSizeOptionDto> = {}): CreateCakeSizeOptionDto => ({
  visible: EnableStatus.ENABLE,
  displayName: SIZE_1,
  lengthCm: 15,
  price: 0,
  description: "",
  ...overrides,
});
const save = (overrides: Partial<CreateCakeSizeOptionDto>) =>
  normalizeSizeOptionsForSave([size(overrides)])[0];

describe("sizeOptionLabel", () => {
  it("1단은 사이즈 이름, 2단은 아래·위 사이즈를 같이 보인다", () => {
    expect(sizeOptionLabel({ displayName: "2호" })).toBe("2호");
    expect(sizeOptionLabel({ displayName: "2호", topDisplayName: null })).toBe("2호");
    expect(sizeOptionLabel({ displayName: "3호", topDisplayName: "1호" })).toBe(
      "2단 (아래 3호 + 위 1호)",
    );
  });
});

describe("normalizeSizeOptionsForSave - id", () => {
  it("화면이 붙인 id는 그대로, 없으면 새로 만든다(사이즈별 추가금이 이 id를 가리킨다)", () => {
    const [kept, created] = normalizeSizeOptionsForSave([
      size({ id: "size_from_web" }),
      size({ displayName: SIZE_2 }),
    ]);
    expect(kept.id).toBe("size_from_web");
    expect(created.id).toMatch(/^size_/);
  });

  it("같은 id가 두 번 오면 뒤의 것은 새 id(한 사이즈가 다른 사이즈를 가리지 않게)", () => {
    const [first, second] = normalizeSizeOptionsForSave([
      size({ id: "size_same" }),
      size({ id: "size_same", displayName: SIZE_2, price: 5000 }),
    ]);
    expect(first.id).toBe("size_same");
    expect(second.id).not.toBe("size_same");
  });
});

describe("normalizeSizeOptionsForSave - 2단", () => {
  it("위 케이크가 아래와 같거나 작으면 저장한다", () => {
    expect(save({ displayName: SIZE_1, topDisplayName: SIZE_1 }).topDisplayName).toBe(SIZE_1);
    expect(save({ displayName: SIZE_3, topDisplayName: MINI }).topDisplayName).toBe(MINI);
  });

  it("위가 더 크거나 도시락을 쌓으면 막는다", () => {
    expect(() => save({ displayName: SIZE_1, topDisplayName: SIZE_2 })).toThrow(
      new BadRequestException(PRODUCT_ERROR_MESSAGES.TIER_TOP_TOO_BIG),
    );
    expect(() => save({ displayName: DOSIRAK, topDisplayName: MINI })).toThrow(
      new BadRequestException(PRODUCT_ERROR_MESSAGES.TIER_SIZE_ONLY),
    );
    expect(() => save({ displayName: SIZE_1, topDisplayName: DOSIRAK })).toThrow(
      new BadRequestException(PRODUCT_ERROR_MESSAGES.TIER_SIZE_ONLY),
    );
  });

  it("1단이면 칸 자체를 남기지 않는다(2단이던 사이즈를 1단으로 바꿔 저장해도)", () => {
    expect(save({})).not.toHaveProperty("topDisplayName");
    expect(save({ topDisplayName: null })).not.toHaveProperty("topDisplayName");
  });
});

describe("normalizeSizeOptionsForSave - 몇 명이 먹는지", () => {
  it("둘 다 적으면 그대로, 하나만 적으면 그 수로, 거꾸로 적으면 작은 쪽부터", () => {
    expect(save({ minPeople: 2, maxPeople: 4 })).toMatchObject({ minPeople: 2, maxPeople: 4 });
    expect(save({ minPeople: 4 })).toMatchObject({ minPeople: 4, maxPeople: 4 });
    expect(save({ maxPeople: 6, minPeople: null })).toMatchObject({ minPeople: 6, maxPeople: 6 });
    expect(save({ minPeople: 8, maxPeople: 5 })).toMatchObject({ minPeople: 5, maxPeople: 8 });
  });

  it("안 적으면 남기지 않는다", () => {
    expect(save({ minPeople: null, maxPeople: null })).not.toHaveProperty("minPeople");
    expect(save({})).not.toHaveProperty("maxPeople");
  });
});

describe("parseSizeOptions", () => {
  it("저장한 2단 사이즈를 다시 읽는다. 형식이 깨진 항목은 버린다", () => {
    const stored = normalizeSizeOptionsForSave([
      size({ id: "size_tier", displayName: SIZE_2, topDisplayName: SIZE_1, price: 20000 }),
    ]);
    const [parsed] = parseSizeOptions([...stored, { id: "x" }, null, "y"]);
    expect(parsed).toMatchObject({ id: "size_tier", displayName: "2호", topDisplayName: "1호" });
    expect(parseSizeOptions([...stored, { id: "x" }, null, "y"])).toHaveLength(1);
    expect(parseSizeOptions(null)).toEqual([]);
  });
});
