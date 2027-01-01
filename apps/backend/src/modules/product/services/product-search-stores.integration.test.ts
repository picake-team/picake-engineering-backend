import { describe, expect, it } from "vitest";

import { LikeStoreDetailService } from "@apps/backend/modules/like/services/like-store-detail.service";
import { SortBy } from "@apps/backend/modules/product/constants/product.constants";
import { GetProductsRequestDto } from "@apps/backend/modules/product/dto/product-list.dto";
import { ProductListService } from "@apps/backend/modules/product/services/product-list.service";
import { GetStoresRequestDto } from "@apps/backend/modules/store/dto/store-list.dto";
import { StoreListService } from "@apps/backend/modules/store/services/store-list.service";
import { getTestPrisma } from "@apps/backend/test/integration/db";
import {
  createTestProduct,
  createTestSeller,
  createTestStore,
} from "@apps/backend/test/integration/factories";

/** 가게 하나와 그 상품들 (사장님마다 사업자번호가 달라야 해 가게마다 사장님을 따로) */
async function storeWith(name: string, address: string, productNames: string[]) {
  const prisma = getTestPrisma();
  const seller = await createTestSeller(prisma);
  const store = await createTestStore(prisma, seller.id, { name, address, roadAddress: address });
  for (const productName of productNames) {
    await createTestProduct(prisma, store.id, { name: productName });
  }
  return store.id;
}

/** 같은 검색을 일반 목록(Prisma)과 후기순(SQL)으로 해서, 둘이 같은 상품을 찾는지도 본다 */
async function productNames(search: string): Promise<string[]> {
  const service = new ProductListService(getTestPrisma());
  const names = async (sortBy: SortBy) => {
    const res = await service.getProductsForUser({
      page: 1,
      limit: 50,
      sortBy,
      search,
    } as GetProductsRequestDto);
    expect(res.meta.totalItems).toBe(res.data.length);
    return res.data.map((p: { name: string }) => p.name).sort();
  };
  const latest = await names(SortBy.LATEST);
  expect(await names(SortBy.REVIEW_COUNT)).toEqual(latest);
  return latest;
}

async function storeIds(search: string): Promise<string[]> {
  const prisma = getTestPrisma();
  const service = new StoreListService(prisma, new LikeStoreDetailService(prisma));
  const res = await service.getStoresForUser({ page: 1, limit: 50, search } as GetStoresRequestDto);
  return res.data.map((s: { id: string }) => s.id).sort();
}

/**
 * 2027-01-02: 전에는 손님이 가게 이름이나 "수원 떡케이크"로 찾으면 결과가 없었다.
 * 상품 이름·태그에는 가게 이름도 동네도 없기 때문이다
 */
describe("손님 검색 — 가게 이름과 동네 (integration)", () => {
  async function setup() {
    const suwon = await storeWith("마음샘플케이크", "경기 수원시 장안구 정자동 1", [
      "환갑 2단 떡케이크",
      "꽃다발 떡케이크",
      "진주 장식 상자",
    ]);
    const gangnam = await storeWith("샘플 하우스", "서울 강남구 역삼동 1", [
      "레터링 케이크",
      "콩가루 떡케이크",
    ]);
    return { suwon, gangnam };
  }

  it("가게 이름으로 찾으면 그 가게 상품이 나온다 (띄어쓰기·앞부분만도)", async () => {
    const { suwon } = await setup();
    const all = ["꽃다발 떡케이크", "진주 장식 상자", "환갑 2단 떡케이크"];
    expect(await productNames("마음샘플케이크")).toEqual(all);
    expect(await productNames("마음 샘플")).toEqual(all);
    expect(await storeIds("마음샘플")).toEqual([suwon]);
    // 짧은 말은 가게 이름으로 보지 않는다
    expect(await productNames("마음")).toEqual([]);
  });

  it("동네만 적으면 그 동네 가게의 상품이 모두 나온다", async () => {
    const { suwon, gangnam } = await setup();
    const all = ["꽃다발 떡케이크", "진주 장식 상자", "환갑 2단 떡케이크"];
    for (const search of ["수원", "수원시", "장안구", "정자동", "경기도", "수원 케이크 맛집"]) {
      expect(await productNames(search), search).toEqual(all);
      expect(await storeIds(search), search).toEqual([suwon]);
    }
    expect(await storeIds("역삼")).toEqual([gangnam]);
    expect(await productNames("부산")).toEqual([]);
  });

  it("동네와 찾는 말을 함께 적으면 그 동네에서 맞는 것만", async () => {
    const { suwon, gangnam } = await setup();
    const suwonRice = ["꽃다발 떡케이크", "환갑 2단 떡케이크"];
    for (const search of [
      "수원 떡케이크",
      "수원떡케이크",
      "떡케이크 수원 장안구",
      "수원역 떡케이크",
    ]) {
      expect(await productNames(search), search).toEqual(suwonRice);
      expect(await storeIds(search), search).toEqual([suwon]);
    }
    expect(await productNames("강남 떡케이크")).toEqual(["콩가루 떡케이크"]);
    expect(await storeIds("강남 레터링")).toEqual([gangnam]);
    // 가게 이름에 동네를 붙여도 그 가게 상품이 모두 나온다
    const all = ["꽃다발 떡케이크", "진주 장식 상자", "환갑 2단 떡케이크"];
    for (const search of ["마음샘플케이크 수원", "수원 마음 샘플 케이크", "장안구 마음샘플"]) {
      expect(await productNames(search), search).toEqual(all);
      expect(await storeIds(search), search).toEqual([suwon]);
    }
    expect(await productNames("강남 마음샘플케이크")).toEqual([]);
    // 서로 다른 동네를 같이 적으면 둘 다에 드는 가게가 없다
    expect(await productNames("수원 강남")).toEqual([]);
  });

  it("전에 찾던 말의 결과는 그대로다", async () => {
    await setup();
    expect(await productNames("떡케이크")).toEqual([
      "꽃다발 떡케이크",
      "콩가루 떡케이크",
      "환갑 2단 떡케이크",
    ]);
    // 진주(펄)는 진주시로 보지 않는다
    expect(await productNames("진주")).toEqual(["진주 장식 상자"]);
  });

  it("다르게 적는 같은 말도 찾는다 (떡케익 = 떡케이크, 앙금꽃 = 앙금플라워)", async () => {
    const { suwon, gangnam } = await setup();
    const named = await storeWith("꽃결케익", "부산 해운대구 우동 1", [
      "앙금플라워 한 송이",
      "딸기 떡케익",
    ]);
    const rice = ["꽃다발 떡케이크", "딸기 떡케익", "콩가루 떡케이크", "환갑 2단 떡케이크"];
    for (const search of ["떡케익", "떡케이크"]) {
      expect(await productNames(search), search).toEqual(rice);
      expect(await storeIds(search), search).toEqual([suwon, gangnam, named].sort());
    }
    expect(await productNames("수원 떡케익")).toEqual(["꽃다발 떡케이크", "환갑 2단 떡케이크"]);
    // 붙여 쓴 말
    expect(await productNames("환갑떡케이크")).toEqual(["환갑 2단 떡케이크"]);
    expect(await productNames("수원꽃다발떡케익")).toEqual(["꽃다발 떡케이크"]);
    expect(await productNames("수제떡케이크")).toEqual(rice);
    // 뒤에 흔히 붙이는 말
    expect(await productNames("떡케이크 전문점 추천")).toEqual(rice);
    expect(await productNames("앙금꽃")).toEqual(["앙금플라워 한 송이"]);
    // 가게 이름도 다르게 적어 찾는다
    expect(await storeIds("꽃결케이크")).toEqual([named]);
    expect(await productNames("꽃결케이크")).toEqual(["딸기 떡케익", "앙금플라워 한 송이"]);
  });
});
