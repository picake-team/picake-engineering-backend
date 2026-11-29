import { describe, expect, it } from "vitest";

import {
  ProductCategoryType,
  ProductOrderMethod,
} from "@apps/backend/modules/product/constants/product.constants";
import {
  buildProductKeywordOrConditions,
  buildProductKeywordSearchSqlCondition,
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
