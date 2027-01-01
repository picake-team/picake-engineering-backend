import { describe, expect, it } from "vitest";

import { splitRegionWord } from "@apps/backend/modules/product/utils/product-search-stores.util";
import { buildStoreWhereForRegionWord } from "@apps/backend/modules/store/utils/region-filter.util";

describe("splitRegionWord — 붙여 쓴 동네와 찾는 말", () => {
  it.each([
    ["수원떡케이크", "수원", "떡케이크"],
    ["수원케이크", "수원", "케이크"],
    ["강남레터링케이크", "강남", "레터링케이크"],
    ["강남구생일", "강남구", "생일"],
    ["수원역", "수원", ""],
  ])("%s → %s + %s", (word, region, rest) => {
    expect(splitRegionWord(word)).toEqual({ region, rest });
  });

  it.each([
    "고양이케이크",
    "고양이",
    "진주쉘케이크",
    "공주케이크",
    "양주잔케이크",
    "장안구",
    "수원",
  ])("%s는 나누지 않는다", (word) => {
    expect(splitRegionWord(word)).toEqual({ region: word, rest: "" });
  });
});

describe("buildStoreWhereForRegionWord", () => {
  it("케이크 모양으로 더 자주 쓰는 말과 한 글자·영어는 동네로 보지 않는다", () => {
    for (const word of ["공주", "진주", "장수", "떡", "heart", "2단", ""]) {
      expect(buildStoreWhereForRegionWord(word)).toBeNull();
    }
    // 시·군·구까지 적으면 동네다
    expect(buildStoreWhereForRegionWord("공주시")).not.toBeNull();
  });
});
