import { describe, expect, it } from "vitest";
import { plainToInstance } from "class-transformer";
import { validate } from "class-validator";

import { ProductCategoryType as C } from "@apps/backend/modules/product/constants/product.constants";
import { GetProductsRequestDto } from "@apps/backend/modules/product/dto/product-list.dto";
import { CreateProductRequestDto } from "@apps/backend/modules/product/dto/product-create.dto";
import { UpdateProductRequestDto } from "@apps/backend/modules/product/dto/product-update.dto";
import { ProductCategoryType as PrismaProductCategoryType } from "@apps/backend/infra/database/prisma/generated/client";
import {
  PRODUCT_CATEGORY_GROUPS,
  groupProductCategoryTypes,
  normalizeProductCategoryTypes,
  productCategoryFromKeyword,
  productCategoryWhereConditions,
} from "@apps/backend/modules/product/utils/product-category.util";

describe("카테고리 묶음", () => {
  it("코드의 카테고리 값과 DB(Prisma) enum 값이 같다", () => {
    expect(Object.values(C).sort()).toEqual(Object.values(PrismaProductCategoryType).sort());
  });

  it("모든 카테고리 값이 묶음 하나에만 들어 있다", () => {
    const flat = PRODUCT_CATEGORY_GROUPS.flat();
    expect(new Set(flat).size).toBe(flat.length);
    expect([...flat].sort()).toEqual(Object.values(C).sort());
  });

  it("고른 값을 묶음별로 나누고 빈 묶음은 뺀다", () => {
    expect(
      groupProductCategoryTypes([C.CHARACTER, C.BIRTHDAY, C.COUPLE, C.SAME_DAY_PICKUP]),
    ).toEqual([[C.BIRTHDAY, C.COUPLE], [C.CHARACTER], [C.SAME_DAY_PICKUP]]);
    expect(groupProductCategoryTypes([])).toEqual([]);
    expect(groupProductCategoryTypes(undefined)).toEqual([]);
  });

  it("하트·2단은 디자인 묶음(11-15 모양 묶음을 합침)", () => {
    expect(groupProductCategoryTypes([C.HEART, C.LETTERING, C.TWO_TIER, C.BIRTHDAY])).toEqual([
      [C.BIRTHDAY],
      [C.HEART, C.LETTERING, C.TWO_TIER],
    ]);
  });

  it("숫자·생화는 디자인 묶음(11-29 더함) — 꽃과 같이 고르면 셋 중 하나", async () => {
    expect(groupProductCategoryTypes([C.FRESH_FLOWER, C.BIRTHDAY, C.NUMBER, C.FLOWER])).toEqual([
      [C.BIRTHDAY],
      [C.FRESH_FLOWER, C.NUMBER, C.FLOWER],
    ]);
    const dto = plainToInstance(GetProductsRequestDto, {
      productCategoryTypes: ["NUMBER", "FRESH_FLOWER"],
    });
    expect(dto.productCategoryTypes).toEqual([C.NUMBER, C.FRESH_FLOWER]);
    expect((await validate(dto)).filter((e) => e.property === "productCategoryTypes")).toEqual([]);
  });

  it("Prisma 조건: 묶음마다 hasSome, 묶음끼리 AND(목록)", () => {
    expect(productCategoryWhereConditions([C.BIRTHDAY, C.CHARACTER, C.FLOWER])).toEqual([
      { productCategoryTypes: { hasSome: [C.BIRTHDAY] } },
      { productCategoryTypes: { hasSome: [C.CHARACTER, C.FLOWER] } },
    ]);
  });

  it("손님 목록에서 당일픽업으로 거르면 견적 받기 상품은 뺀다(바로 예약 상품만, 기획 I-01)", () => {
    expect(
      productCategoryWhereConditions([C.BIRTHDAY, C.SAME_DAY_PICKUP], { customerList: true }),
    ).toEqual([
      { productCategoryTypes: { hasSome: [C.BIRTHDAY] } },
      { productCategoryTypes: { hasSome: [C.SAME_DAY_PICKUP] }, orderMethod: "RESERVATION" },
    ]);
  });

  it("사장님 자기 목록은 고른 분류 그대로(견적 받기 상품도 보인다)", () => {
    expect(productCategoryWhereConditions([C.SAME_DAY_PICKUP])).toEqual([
      { productCategoryTypes: { hasSome: [C.SAME_DAY_PICKUP] } },
    ]);
  });
});

describe("옛 카테고리 값", () => {
  it("연인·기념일·가족·친구를 새 값으로 바꾸고 겹친 것은 하나만 남긴다", () => {
    expect(
      normalizeProductCategoryTypes(["LOVER", "ANNIVERSARY", "FAMILY", "FRIEND", "BIRTHDAY"]),
    ).toEqual([C.COUPLE, C.THANKS, C.BIRTHDAY]);
  });

  it("없앤 값(빈티지·입체)은 조용히 뺀다", async () => {
    expect(normalizeProductCategoryTypes(["VINTAGE", "SCULPTED", "BIRTHDAY"])).toEqual([
      C.BIRTHDAY,
    ]);
    const dto = plainToInstance(GetProductsRequestDto, { productCategoryTypes: "VINTAGE" });
    expect(dto.productCategoryTypes).toEqual([]);
    expect((await validate(dto)).filter((e) => e.property === "productCategoryTypes")).toEqual([]);
  });

  it("Object 기본 이름(constructor 등)은 옛 값으로 보지 않는다", () => {
    expect(normalizeProductCategoryTypes(["constructor", "toString"])).toEqual([
      "constructor",
      "toString",
    ]);
  });

  it("모르는 값은 그대로 두어 검사에서 막힌다", async () => {
    const dto = plainToInstance(GetProductsRequestDto, { productCategoryTypes: ["NOPE"] });
    const errors = await validate(dto);
    expect(errors.some((e) => e.property === "productCategoryTypes")).toBe(true);
  });

  it("상품 등록·수정 본문의 옛 값도 새 값으로 바꾸고 겹친 것을 지운다(레터링은 보낸 그대로)", () => {
    const created = plainToInstance(CreateProductRequestDto, {
      productCategoryTypes: ["LOVER", "ANNIVERSARY", "LETTERING", "LETTERING"],
    });
    expect(created.productCategoryTypes).toEqual([C.COUPLE, C.LETTERING]);
    // 수정: 빈 배열은 "전부 지우기"로 그대로, 안 보내면 바꾸지 않음(undefined)
    expect(
      plainToInstance(UpdateProductRequestDto, { productCategoryTypes: [] }).productCategoryTypes,
    ).toEqual([]);
    expect(plainToInstance(UpdateProductRequestDto, {}).productCategoryTypes).toBeUndefined();
  });

  it("상품 등록·수정 본문의 없앤 값(빈티지·입체)도 빼고 검사를 통과한다(배포 사이 옛 사장님 화면)", async () => {
    const created = plainToInstance(CreateProductRequestDto, {
      productCategoryTypes: ["VINTAGE", "HEART", "SCULPTED"],
    });
    expect(created.productCategoryTypes).toEqual([C.HEART]);
    const updated = plainToInstance(UpdateProductRequestDto, { productCategoryTypes: ["VINTAGE"] });
    // 없앤 값만 오면 빈 배열(수정에서는 "전부 지우기"와 같다)
    expect(updated.productCategoryTypes).toEqual([]);
    for (const dto of [created, updated]) {
      expect((await validate(dto)).filter((e) => e.property === "productCategoryTypes")).toEqual(
        [],
      );
    }
  });

  it("목록 요청에 옛 값 하나가 와도(쿼리 문자열) 새 값 배열로 받는다", async () => {
    const dto = plainToInstance(GetProductsRequestDto, { productCategoryTypes: "LOVER" });
    expect(dto.productCategoryTypes).toEqual([C.COUPLE]);
    const errors = await validate(dto);
    expect(errors.filter((e) => e.property === "productCategoryTypes")).toEqual([]);
  });
});

describe("검색어 → 같은 뜻 카테고리", () => {
  it.each([
    ["연인", C.COUPLE],
    ["남친", C.COUPLE],
    ["100일", C.COUPLE],
    ["결혼 기념일", C.COUPLE],
    ["엄마", C.THANKS],
    ["선생님", C.THANKS],
    ["친구 케이크", C.BIRTHDAY],
    ["생일케이크", C.BIRTHDAY],
    ["#레터링", C.LETTERING],
    ["레터링케이크", C.LETTERING],
    ["돌잔치", C.BABY],
    ["합격", C.CONGRATS],
    ["프로포즈", C.WEDDING],
    ["크리스마스", C.SEASON],
    ["2단", C.TWO_TIER],
    ["숫자", C.NUMBER],
    ["숫자케이크", C.NUMBER],
    ["넘버", C.NUMBER],
    ["생화", C.FRESH_FLOWER],
    ["생화 케이크", C.FRESH_FLOWER],
    // 생화를 따로 나눠도 꽃·플라워는 그대로 꽃(크림으로 짠 꽃)
    ["꽃", C.FLOWER],
    ["플라워", C.FLOWER],
    ["생신 케이크", C.THANKS],
    ["부모님 생신", C.THANKS],
    ["환갑", C.THANKS],
    ["회갑케이크", C.THANKS],
    ["칠순잔치", C.THANKS],
    ["생일케이크", C.BIRTHDAY],
  ])("%s → %s", (keyword, category) => {
    expect(productCategoryFromKeyword(keyword)).toBe(category);
  });

  it("카테고리와 상관없는 말은 잇지 않는다", () => {
    expect(productCategoryFromKeyword("곰돌이")).toBeUndefined();
    expect(productCategoryFromKeyword("케이크")).toBeUndefined();
    // 없앤 카테고리 말은 이름 검색으로만 찾는다
    expect(productCategoryFromKeyword("빈티지")).toBeUndefined();
    expect(productCategoryFromKeyword("입체")).toBeUndefined();
    expect(productCategoryFromKeyword("  ")).toBeUndefined();
  });
});
