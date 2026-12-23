import { describe, expect, it } from "vitest";

import { LikeStoreDetailService } from "@apps/backend/modules/like/services/like-store-detail.service";
import { StoreListService } from "@apps/backend/modules/store/services/store-list.service";
import { GetStoresRequestDto } from "@apps/backend/modules/store/dto/store-list.dto";
import { StoreSortBy } from "@apps/backend/modules/store/constants/store.constants";
import { getTestPrisma } from "@apps/backend/test/integration/db";
import {
  createTestProduct,
  createTestSeller,
  createTestStore,
} from "@apps/backend/test/integration/factories";

const newService = () => {
  const prisma = getTestPrisma();
  return new StoreListService(prisma, new LikeStoreDetailService(prisma));
};

/** 주소마다 손님에게 보이는 가게 하나(사장님마다 사업자번호가 달라야 해 가게마다 사장님을 따로) */
async function storeAt(address: string, overrides: { createdAt?: Date } = {}) {
  const prisma = getTestPrisma();
  const seller = await createTestSeller(prisma);
  const store = await createTestStore(prisma, seller.id, {
    address,
    roadAddress: address,
    ...overrides,
  });
  await createTestProduct(prisma, store.id);
  return store.id;
}

async function idsFor(service: StoreListService, regions: string): Promise<string[]> {
  const res = await service.getStoresForUser({
    page: 1,
    limit: 50,
    regions,
  } as GetStoresRequestDto);
  return res.data.map((s: { id: string }) => s.id).sort();
}

/**
 * 동네 거르기: 시·도는 주소 맨 앞, 시·군·구는 낱말로만(12-23).
 * 글자 일부만 맞아도 넣던 때는 달서구가 서구에, 부산 해운대구가 대구에, 남양주시가 양주시에, 경기 광주시가 광주광역시에 걸렸다
 */
describe("가게 목록 동네 거르기 (integration)", () => {
  it("겹치는 이름을 다른 동네로 넣지 않는다", async () => {
    const service = newService();
    const daeguSeogu = await storeAt("대구 서구 국채보상로 1");
    const daeguDalseo = await storeAt("대구 달서구 월배로 1");
    await storeAt("부산 해운대구 해운대로 1");
    const namyangju = await storeAt("경기 남양주시 경춘로 1");
    const yangju = await storeAt("경기 양주시 부흥로 1");
    const gyeonggiGwangju = await storeAt("경기 광주시 오포읍 문형로 1");
    const gwangjuDong = await storeAt("광주 동구 금남로 1");
    const cheongjuLongName = await storeAt("충청북도 청주시 상당구 상당로 1");

    expect(await idsFor(service, "대구:서구")).toEqual([daeguSeogu]);
    expect(await idsFor(service, "대구:전지역")).toEqual([daeguSeogu, daeguDalseo].sort());
    expect(await idsFor(service, "경기:양주시")).toEqual([yangju]);
    expect(await idsFor(service, "경기:남양주시")).toEqual([namyangju]);
    expect(await idsFor(service, "광주:전지역")).toEqual([gwangjuDong]);
    expect(await idsFor(service, "경기:광주시")).toEqual([gyeonggiGwangju]);
    // 긴 시·도 이름으로 적힌 주소도 같은 시·도로
    expect(await idsFor(service, "충북:청주시")).toEqual([cheongjuLongName]);
  });

  it("합쳐진 '전남광주통합특별시' 주소는 구면 광주, 시·군이면 전남으로 가른다(12-23)", async () => {
    const service = newService();
    const gwangju = await storeAt("전남광주통합특별시 서구 상무중앙로 3");
    const gwangjuOld = await storeAt("광주 북구 용봉로 1");
    const suncheon = await storeAt("전남광주통합특별시 순천시 중앙로 100");
    const damyang = await storeAt("전남광주통합특별시 담양군 담양읍 중앙로 1");
    const yeosuOld = await storeAt("전남 여수시 시청로 1");
    await storeAt("전북특별자치도 전주시 완산구 홍산로 2");

    expect(await idsFor(service, "광주:전지역")).toEqual([gwangju, gwangjuOld].sort());
    expect(await idsFor(service, "광주:서구")).toEqual([gwangju]);
    expect(await idsFor(service, "전남:전지역")).toEqual([suncheon, damyang, yeosuOld].sort());
    expect(await idsFor(service, "전남:순천시")).toEqual([suncheon]);

    const counts = await service.getRegionCounts();
    const count = (depth1: string, depth2: string) =>
      counts.find((g) => g.depth1.label === depth1)!.depth2.find((d) => d.label === depth2)!
        .storeCount;
    expect(count("광주", "전지역")).toBe(2);
    expect(count("광주", "서구")).toBe(1);
    expect(count("전남", "전지역")).toBe(3);
    expect(count("전남", "담양·장성")).toBe(1);
  });

  it("인천의 새 구(제물포·영종·서해·검단)와 옛 구 이름 주소를 모두 찾는다(2026-07-01 개편)", async () => {
    const service = newService();
    const seohae = await storeAt("인천 서해구 청라라임로 1");
    const oldSeogu = await storeAt("인천 서구 가정로 1");
    const geomdan = await storeAt("인천 검단구 완정로 1");
    const jemulpo = await storeAt("인천 제물포구 송림로 1");
    await storeAt("인천 남동구 구월로 1");

    expect(await idsFor(service, "인천:서해구,인천:서구")).toEqual([seohae, oldSeogu].sort());
    expect(await idsFor(service, "인천:검단구")).toEqual([geomdan]);
    expect(await idsFor(service, "인천:제물포구,인천:동구,인천:중구")).toEqual([jemulpo]);
    const incheon = (await service.getRegionCounts()).find((g) => g.depth1.label === "인천")!;
    expect(incheon.depth2.find((d) => d.label === "서해구")!.storeCount).toBe(2);
    expect(incheon.depth2.find((d) => d.label === "전지역")!.storeCount).toBe(5);
  });

  it("동네별 가게 수도 같은 규칙으로 센다", async () => {
    await storeAt("대구 달서구 월배로 1");
    await storeAt("부산 해운대구 해운대로 1");
    const counts = await newService().getRegionCounts();
    const daegu = counts.find((g) => g.depth1.label === "대구")!;
    expect(daegu.depth2.find((d) => d.label === "서구")!.storeCount).toBe(0);
    expect(daegu.depth2.find((d) => d.label === "달서구")!.storeCount).toBe(1);
    expect(daegu.depth2.find((d) => d.label === "전지역")!.storeCount).toBe(1);
  });
});

/** 같은 값끼리도 늘 같은 순서(마지막에 id) — 쪽을 넘겨도 가게가 겹치거나 빠지지 않는다(12-23) */
describe("가게 목록 정렬 끝 순서 (integration)", () => {
  it("저장 수·만든 때가 같으면 id 순서로, 쪽마다 이어진다", async () => {
    const service = newService();
    const createdAt = new Date("2026-12-01T00:00:00.000Z");
    const ids: string[] = [];
    for (let i = 0; i < 7; i += 1)
      ids.push(await storeAt(`서울 강남구 테헤란로 ${i}`, { createdAt }));

    for (const sortBy of [StoreSortBy.POPULAR, StoreSortBy.LATEST, StoreSortBy.RATING_AVG]) {
      const seen: string[] = [];
      for (let page = 1; page <= 3; page += 1) {
        const res = await service.getStoresForUser({
          page,
          limit: 3,
          sortBy,
        } as GetStoresRequestDto);
        seen.push(...res.data.map((s: { id: string }) => s.id));
      }
      expect(seen).toEqual([...ids].sort());
    }
  });
});
