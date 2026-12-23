import { describe, expect, it } from "vitest";
import { plainToInstance } from "class-transformer";

import { EnableStatus, Prisma } from "@apps/backend/infra/database/prisma/generated/client";
import { LikeStoreDetailService } from "@apps/backend/modules/like/services/like-store-detail.service";
import { StoreListService } from "@apps/backend/modules/store/services/store-list.service";
import { GetStoresRequestDto } from "@apps/backend/modules/store/dto/store-list.dto";
import type { JwtVerifiedPayload } from "@apps/backend/modules/auth/types/auth.types";
import type {
  GetProductsRequestDto,
  GetSellerProductsRequestDto,
} from "@apps/backend/modules/product/dto/product-list.dto";
import { ProductListService } from "@apps/backend/modules/product/services/product-list.service";
import {
  type CakeSizeDisplayName,
  ProductCategoryType as C,
  SortBy,
} from "@apps/backend/modules/product/constants/product.constants";
import { getTestPrisma } from "@apps/backend/test/integration/db";
import {
  createTestProduct,
  createTestSeller,
  createTestStore,
} from "@apps/backend/test/integration/factories";

/** 가게 이름도 여러 말의 차례·"케이크"에 걸리지 않게(2026-12-23). 상품으로 찾는 길은 product-list 시험이 본다 */
describe("가게 이름 찾기 (integration)", () => {
  it("말이 모두 이름에 있으면 차례가 달라도 나오고, 하나라도 없으면 안 나온다", async () => {
    const prisma = getTestPrisma();
    const service = new StoreListService(prisma, new LikeStoreDetailService(prisma));
    const store = await createTestStore(prisma, (await createTestSeller(prisma)).id, {
      name: "달콤 공방 연남",
    });
    const find = async (search: string) =>
      (
        await service.getStoresForUser({ page: 1, limit: 50, search } as GetStoresRequestDto)
      ).data.map((s: { id: string }) => s.id);

    expect(await find("달콤 케이크")).toEqual([store.id]);
    expect(await find("연남 달콤")).toEqual([store.id]);
    expect(await find("달콤 공방")).toEqual([store.id]);
    expect(await find("달콤 강남")).toEqual([]);
  });
});

/**
 * 손님 가게 목록의 케이크 크기 거르기(도시락·미니·1호…).
 * 상품 상태는 DB에서 enum이라 직접 쓴 SQL에서 글자와 그대로 비교하면 오류가 났다(2026-11-12 상용 로그로 찾음).
 */
describe("가게 목록 케이크 크기 거르기 (integration)", () => {
  const sizeOptions = (names: string[]) =>
    names.map((displayName, i) => ({
      id: `size-${i}`,
      displayName,
      lengthCm: 10,
      price: 0,
      description: "",
      visible: EnableStatus.ENABLE,
    })) as unknown as Prisma.InputJsonValue;

  it("도시락 크기가 있는 판매 중 상품의 가게만 나온다", async () => {
    const prisma = getTestPrisma();
    const service = new StoreListService(prisma, new LikeStoreDetailService(prisma));
    // 한 사장님의 가게는 사업자번호가 겹치면 안 되므로 가게마다 사장님을 따로 만든다
    const newStore = async () => createTestStore(prisma, (await createTestSeller(prisma)).id);
    const withDosirak = await newStore();
    const onlyMini = await newStore();
    const hidden = await newStore();
    await createTestProduct(prisma, withDosirak.id, {
      cakeSizeOptions: sizeOptions(["도시락", "1호"]),
    });
    await createTestProduct(prisma, onlyMini.id, { cakeSizeOptions: sizeOptions(["미니"]) });
    await createTestProduct(prisma, hidden.id, {
      cakeSizeOptions: sizeOptions(["도시락"]),
      visibilityStatus: EnableStatus.DISABLE,
    });

    const res = await service.getStoresForUser({
      page: 1,
      limit: 50,
      sizes: ["도시락" as CakeSizeDisplayName],
    } as GetStoresRequestDto);

    const ids = res.data.map((s: { id: string }) => s.id);
    expect(ids).toContain(withDosirak.id);
    expect(ids).not.toContain(onlyMini.id);
    expect(ids).not.toContain(hidden.id);
  });

  it("사장님이 '판매'를 끈 사이즈로는 상품도 가게도 나오지 않고, 사장님 자기 목록에는 나온다(12-23 검토)", async () => {
    const prisma = getTestPrisma();
    const seller = await createTestSeller(prisma);
    const store = await createTestStore(prisma, seller.id);
    const [dosirak, one] = sizeOptions(["도시락", "1호"]) as unknown as Record<string, unknown>[];
    const product = await createTestProduct(prisma, store.id, {
      cakeSizeOptions: [
        { ...dosirak, visible: EnableStatus.DISABLE },
        one,
      ] as unknown as Prisma.InputJsonValue,
    });
    const stores = new StoreListService(prisma, new LikeStoreDetailService(prisma));
    const products = new ProductListService(prisma);
    const find = async (size: string) => {
      const query = { page: 1, limit: 50, sizes: [size as CakeSizeDisplayName] };
      const [s, p, mine] = await Promise.all([
        stores.getStoresForUser(query as GetStoresRequestDto),
        products.getProductsForUser({ ...query, sortBy: SortBy.LATEST } as GetProductsRequestDto),
        products.getProductsForSeller(
          { ...query, storeId: store.id, sortBy: SortBy.LATEST } as GetSellerProductsRequestDto,
          { sub: seller.id } as JwtVerifiedPayload,
        ),
      ]);
      return {
        가게: s.data.some((x: { id: string }) => x.id === store.id),
        상품: p.data.some((x: { id: string }) => x.id === product.id),
        사장님목록: mine.data.some((x: { id: string }) => x.id === product.id),
      };
    };

    expect(await find("도시락")).toEqual({ 가게: false, 상품: false, 사장님목록: true });
    expect(await find("1호")).toEqual({ 가게: true, 상품: true, 사장님목록: true });
  });
});

/**
 * 스토어 목록 카테고리 거르기(11-15 묶음): 상품 하나가 묶음마다 맞아야 그 가게가 나온다.
 * 가게에 생일 상품과 캐릭터 상품이 따로 있으면 "생일 + 캐릭터"에는 나오지 않는다.
 */
describe("스토어 목록 카테고리 거르기 (integration)", () => {
  it("한 상품이 묶음마다 맞는 가게만, 같은 묶음은 또는", async () => {
    const prisma = getTestPrisma();
    const seller = await createTestSeller(prisma);
    const split = await createTestStore(prisma, seller.id, { name: "나눠 파는 가게" });
    await createTestProduct(prisma, split.id, { name: "생일", productCategoryTypes: [C.BIRTHDAY] });
    await createTestProduct(prisma, split.id, {
      name: "캐릭터",
      productCategoryTypes: [C.CHARACTER],
    });
    const both = await createTestStore(prisma, seller.id, {
      name: "생일 캐릭터 가게",
      // 같은 사장님의 두 번째 가게(사업자 번호·허가 번호가 같으면 만들 수 없다)
      businessNo: "000-00-00001",
      permissionManagementNumber: "제0000-0001호",
    });
    await createTestProduct(prisma, both.id, {
      name: "생일 캐릭터",
      productCategoryTypes: [C.BIRTHDAY, C.CHARACTER],
    });

    const service = new StoreListService(prisma, {} as unknown as LikeStoreDetailService);
    const names = async (productCategoryTypes: C[]) =>
      (
        await service.getStoresForUser(
          plainToInstance(GetStoresRequestDto, { page: 1, limit: 20, productCategoryTypes }),
        )
      ).data
        .map((s) => s.name)
        .sort();

    expect(await names([C.BIRTHDAY, C.CHARACTER])).toEqual(["생일 캐릭터 가게"]);
    expect(await names([C.BIRTHDAY])).toEqual(["나눠 파는 가게", "생일 캐릭터 가게"]);
    expect(await names([C.BIRTHDAY, C.COUPLE])).toEqual(["나눠 파는 가게", "생일 캐릭터 가게"]);
  });
});

const BUSINESS_RAW_KEYS = [
  "businessNo",
  "representativeName",
  "openingDate",
  "businessName",
  "businessSector",
  "businessType",
  "permissionManagementNumber",
] as const;

/** 손님 문의 "손님에게 보이기"(기획 I-01 2026-11-19): 끈 연락처는 손님 응답에서 빠지고 사장님 화면에는 남는다 */
describe("가게 연락처 손님에게 보이기 (integration)", () => {
  it("끈 전화·카톡·인스타는 손님 상세에서 빠지고, 사장님 상세에는 값과 스위치가 그대로", async () => {
    const prisma = getTestPrisma();
    const service = new StoreListService(prisma, new LikeStoreDetailService(prisma));
    const seller = await createTestSeller(prisma);
    const store = await createTestStore(prisma, seller.id, {
      phoneNumber: "02-123-4567",
      kakaoChannelId: "_abcd",
      instagramId: "moon_cake",
      phoneVisible: false,
      instagramVisible: false,
      chatInquiryVisible: false,
    });
    await createTestProduct(prisma, store.id);

    const forCustomer = await service.getStoreByIdForUser(store.id);
    expect(forCustomer.phoneNumber).toBeUndefined();
    // 사업자 정보 원본은 손님 응답에 싣지 않는다(개인정보 최소 제공, hq 법무 LG-01)
    for (const key of BUSINESS_RAW_KEYS) {
      expect(forCustomer).not.toHaveProperty(key);
    }
    expect(forCustomer.instagramId).toBeUndefined();
    expect(forCustomer.kakaoChannelId).toBe("_abcd");
    expect(forCustomer).toMatchObject({
      chatInquiryVisible: false,
      kakaoChannelVisible: true,
      instagramVisible: false,
      phoneVisible: false,
    });

    const forSeller = await service.getStoreByIdForSeller(store.id, {
      sub: seller.id,
      aud: "seller",
    } as never);
    expect(forSeller).toMatchObject({
      phoneNumber: "02-123-4567",
      instagramId: "moon_cake",
      phoneVisible: false,
      instagramVisible: false,
      businessNo: store.businessNo,
      representativeName: store.representativeName,
      openingDate: store.openingDate,
    });

    // 손님 목록에도 사업자 정보 원본은 없다
    const list = await service.getStoresForUser(
      plainToInstance(GetStoresRequestDto, { page: 1, limit: 50 }),
    );
    const inList = list.data.find((s) => s.id === store.id);
    expect(inList).toBeDefined();
    for (const key of BUSINESS_RAW_KEYS) {
      expect(inList).not.toHaveProperty(key);
    }
  });
});

/** 가게 카드 사진 줄(productRepresentativeImages)은 손님에게 보이는 상품만(12-22 검토) */
describe("가게 카드 사진 줄 (integration)", () => {
  it("숨긴 상품 사진은 가게 목록·상세 카드에 나가지 않고, 판매중지는 상품 목록처럼 나간다", async () => {
    const prisma = getTestPrisma();
    const service = new StoreListService(prisma, new LikeStoreDetailService(prisma));
    const store = await createTestStore(prisma, (await createTestSeller(prisma)).id);
    const visible = await createTestProduct(prisma, store.id, {
      images: ["https://cdn.test/visible.jpg"],
    });
    const soldOut = await createTestProduct(prisma, store.id, {
      images: ["https://cdn.test/sold-out.jpg"],
      salesStatus: EnableStatus.DISABLE,
    });
    await createTestProduct(prisma, store.id, {
      images: ["https://cdn.test/hidden.jpg"],
      visibilityStatus: EnableStatus.DISABLE,
    });

    const detail = await service.getStoreByIdForUser(store.id);
    const list = await service.getStoresForUser({ page: 1, limit: 50 } as GetStoresRequestDto);
    const card = list.data.find((s: { id: string }) => s.id === store.id) as typeof detail;

    for (const res of [detail, card]) {
      const urls = res.productRepresentativeImages.map((i: { imageUrl: string }) => i.imageUrl);
      expect(urls.sort()).toEqual([
        "https://cdn.test/sold-out.jpg",
        "https://cdn.test/visible.jpg",
      ]);
      expect(
        res.productRepresentativeImages.map((i: { productId: string }) => i.productId).sort(),
      ).toEqual([visible.id, soldOut.id].sort());
    }
  });
});
