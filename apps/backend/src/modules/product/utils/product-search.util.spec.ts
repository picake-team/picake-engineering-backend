import { describe, expect, it } from "vitest";

import {
  ProductCategoryType,
  ProductOrderMethod,
} from "@apps/backend/modules/product/constants/product.constants";
import {
  buildProductKeywordOrConditions,
  buildProductKeywordSearchSqlCondition,
  getProductSearchTagVariants,
  productSearchWords,
  searchSpellings,
} from "@apps/backend/modules/product/utils/product-search.util";

describe("검색어가 당일픽업 분류로 이어질 때(기획 I-01)", () => {
  it("손님 목록은 당일픽업 줄에 예약 받기 상품만", () => {
    const conditions = buildProductKeywordOrConditions("당일픽업", { customerList: true });
    expect(conditions).toContainEqual({
      productCategoryTypes: { has: ProductCategoryType.SAME_DAY_PICKUP },
      orderMethod: ProductOrderMethod.RESERVATION,
    });
  });

  it("사장님 목록은 분류 그대로", () => {
    const conditions = buildProductKeywordOrConditions("당일픽업");
    expect(conditions).toContainEqual({
      productCategoryTypes: { has: ProductCategoryType.SAME_DAY_PICKUP },
    });
  });

  it("다른 분류로 이어지는 검색어는 주문 방법을 보지 않는다", () => {
    const conditions = buildProductKeywordOrConditions("생일", { customerList: true });
    expect(conditions.some((c) => "orderMethod" in c)).toBe(false);
  });

  it("SQL 조건도 손님 목록이면 order_method를 본다", () => {
    const customer = buildProductKeywordSearchSqlCondition("당일", "p", { customerList: true });
    const seller = buildProductKeywordSearchSqlCondition("당일", "p");
    expect(customer.sql).toContain("p.order_method");
    expect(customer.values).toContain(ProductOrderMethod.RESERVATION);
    expect(seller.sql).not.toContain("order_method");
  });
});

describe("productSearchWords — 여러 말로 찾기(12-23)", () => {
  it("거르는 힘이 없는 말은 빼고, 붙여 쓴 케이크는 앞말로", () => {
    expect(productSearchWords("초코 빈티지 케이크")).toEqual(["초코", "빈티지"]);
    expect(productSearchWords("곰인형케이크")).toEqual(["곰인형"]);
    expect(productSearchWords("#빈티지 하트")).toEqual(["빈티지", "하트"]);
    expect(productSearchWords("딸기 딸기 케이크")).toEqual(["딸기"]);
    expect(productSearchWords("떡케이크 추천")).toEqual(["떡케이크"]);
    expect(productSearchWords("선물용 꽃 케이크 파는 곳")).toEqual(["꽃"]);
    // 흔히 붙이는 말만 남으면 그 말로 찾는다
    expect(productSearchWords("선물 케이크")).toEqual(["선물"]);
  });

  it("한 말이거나 남는 말이 없으면 빈 배열(친 말 그대로만 찾는다)", () => {
    expect(productSearchWords("곰")).toEqual([]);
    expect(productSearchWords("케이크")).toEqual([]);
    expect(productSearchWords("주문제작 케이크")).toEqual([]);
    expect(productSearchWords("  ")).toEqual([]);
  });

  it("한 글자만 남는 붙여 쓴 말은 그대로 둔다(떡 → 엉뚱한 이름)", () => {
    expect(productSearchWords("떡케이크")).toEqual([]);
    expect(productSearchWords("쑥 떡케이크")).toEqual(["쑥", "떡케이크"]);
  });

  it("붙여 쓴 떡케이크는 앞말과 떡케이크로 나눈다(2027-01-02)", () => {
    expect(productSearchWords("환갑떡케이크")).toEqual(["환갑", "떡케이크"]);
    expect(productSearchWords("#2단떡케익")).toEqual(["2단", "떡케익"]);
    // 앞말이 거르는 힘이 없는 말이면 떡케이크만
    expect(productSearchWords("수제떡케이크")).toEqual(["떡케이크"]);
  });

  it("말은 여섯 개까지만 본다", () => {
    expect(productSearchWords("가 나 다 라 마 바 사 아")).toHaveLength(6);
  });
});

describe("다르게 적는 같은 말(2027-01-02)", () => {
  it("케익·케이크, 앙금꽃·앙금플라워를 서로 바꿔 본다", () => {
    expect(searchSpellings("떡케익")).toEqual(["떡케익", "떡케이크"]);
    expect(searchSpellings("떡케이크")).toEqual(["떡케이크", "떡케익"]);
    expect(searchSpellings("앙금꽃 떡케익").sort()).toEqual(
      ["앙금꽃 떡케익", "앙금꽃 떡케이크", "앙금플라워 떡케익", "앙금플라워 떡케이크"].sort(),
    );
    expect(searchSpellings("초코")).toEqual(["초코"]);
  });

  it("이름과 태그를 모두 그렇게 찾는다(목록 조건·정렬용 SQL 같게)", () => {
    const names = buildProductKeywordOrConditions("떡케익").flatMap((c) =>
      c.name && typeof c.name === "object" ? [c.name.contains] : [],
    );
    expect(names).toEqual(["떡케익", "떡케이크"]);
    expect(getProductSearchTagVariants("떡케익")).toEqual([
      "떡케익",
      "#떡케익",
      "떡케이크",
      "#떡케이크",
    ]);
    const { values } = buildProductKeywordSearchSqlCondition("떡케익", "p");
    expect(values).toEqual(expect.arrayContaining(["%떡케익%", "%떡케이크%", "#떡케이크"]));
  });
});

describe("검색어가 디자인 분류로 이어질 때", () => {
  it("숫자·생화 검색어는 새 분류 상품도 찾는다(11-29)", () => {
    expect(buildProductKeywordOrConditions("숫자 케이크", { customerList: true })).toContainEqual({
      productCategoryTypes: { has: ProductCategoryType.NUMBER },
    });
    expect(buildProductKeywordOrConditions("#생화")).toContainEqual({
      productCategoryTypes: { has: ProductCategoryType.FRESH_FLOWER },
    });
    expect(buildProductKeywordSearchSqlCondition("넘버", "p").values).toContain(
      ProductCategoryType.NUMBER,
    );
  });
});
