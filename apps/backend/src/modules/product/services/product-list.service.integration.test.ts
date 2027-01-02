import { describe, expect, it } from "vitest";
import { plainToInstance } from "class-transformer";

import { ProductListService } from "@apps/backend/modules/product/services/product-list.service";
import {
  GetProductsRequestDto,
  GetSellerProductsRequestDto,
} from "@apps/backend/modules/product/dto/product-list.dto";
import type { JwtVerifiedPayload } from "@apps/backend/modules/auth/types/auth.types";
import {
  ProductCategoryType as C,
  SortBy,
} from "@apps/backend/modules/product/constants/product.constants";
import { getTestPrisma } from "@apps/backend/test/integration/db";
import {
  createTestProduct,
  createTestSeller,
  createTestStore,
} from "@apps/backend/test/integration/factories";

/**
 * 손님 상품 목록의 카테고리 거르기(11-15 묶음): 묶음 안은 또는, 묶음끼리는 그리고.
 * 정렬마다 쓰는 길이 달라(최신순 = Prisma 조건, 후기순 = SQL 조건) 둘 다 본다.
 */
describe("상품 목록 카테고리 거르기 (integration)", () => {
  async function seed() {
    const prisma = getTestPrisma();
    const seller = await createTestSeller(prisma);
    const store = await createTestStore(prisma, seller.id);
    const mk = (name: string, productCategoryTypes: C[]) =>
      createTestProduct(prisma, store.id, { name, productCategoryTypes });
    await mk("곰돌이 생일", [C.BIRTHDAY, C.CHARACTER]);
    await mk("꽃 생일", [C.BIRTHDAY, C.FLOWER]);
    await mk("커플 곰", [C.COUPLE, C.CHARACTER]);
    await mk("기본 케이크", []);
    return new ProductListService(prisma);
  }

  const names = (res: { data: { name: string }[] }) => res.data.map((p) => p.name).sort();
  const query = (q: Record<string, unknown>) =>
    plainToInstance(GetProductsRequestDto, { page: 1, limit: 20, sortBy: SortBy.LATEST, ...q });

  it.each([SortBy.LATEST, SortBy.REVIEW_COUNT])(
    "묶음 안은 또는, 묶음끼리는 그리고 (%s)",
    async (sortBy) => {
      const service = await seed();

      // 같은 묶음(상황) 둘 = 둘 중 하나
      expect(
        names(
          await service.getProductsForUser(
            query({ sortBy, productCategoryTypes: [C.BIRTHDAY, C.COUPLE] }),
          ),
        ),
      ).toEqual(["곰돌이 생일", "꽃 생일", "커플 곰"]);

      // 다른 묶음(상황 + 디자인) = 둘 다 맞는 것만
      expect(
        names(
          await service.getProductsForUser(
            query({ sortBy, productCategoryTypes: [C.BIRTHDAY, C.CHARACTER] }),
          ),
        ),
      ).toEqual(["곰돌이 생일"]);

      // 상황 하나 + 디자인 둘 = 생일이면서 캐릭터나 꽃
      expect(
        names(
          await service.getProductsForUser(
            query({ sortBy, productCategoryTypes: [C.BIRTHDAY, C.CHARACTER, C.FLOWER] }),
          ),
        ),
      ).toEqual(["곰돌이 생일", "꽃 생일"]);
    },
  );

  it("옛 값(LOVER)으로 와도 연인·기념일로 거른다", async () => {
    const service = await seed();
    expect(
      names(await service.getProductsForUser(query({ productCategoryTypes: "LOVER" }))),
    ).toEqual(["커플 곰"]);
  });

  it.each([SortBy.LATEST, SortBy.REVIEW_COUNT])(
    "검색어가 같은 뜻 카테고리면 그 카테고리 상품도 찾는다 (%s)",
    async (sortBy) => {
      const service = await seed();
      // 이름에 "남친"이 없어도 연인·기념일 상품이 나온다
      expect(names(await service.getProductsForUser(query({ sortBy, search: "남친" })))).toEqual([
        "커플 곰",
      ]);
      // 이름으로도 그대로 찾는다
      expect(names(await service.getProductsForUser(query({ sortBy, search: "곰" })))).toEqual([
        "곰돌이 생일",
        "커플 곰",
      ]);
    },
  );
});

/** 친 말이 이름에 그대로 있어야만 나오던 것(2026-12-23 — "빈티지 케이크"로 "빈티지 하트 케이크"를 못 찾음) */
describe("여러 말로 상품 찾기 (integration)", () => {
  async function seed() {
    const prisma = getTestPrisma();
    const seller = await createTestSeller(prisma);
    const store = await createTestStore(prisma, seller.id);
    await createTestProduct(prisma, store.id, { name: "빈티지 하트 케이크" });
    await createTestProduct(prisma, store.id, { name: "초코 도시락", searchTags: ["#빈티지"] });
    await createTestProduct(prisma, store.id, { name: "소용돌이 롤" });
    await createTestProduct(prisma, store.id, { name: "우리 아기 돌상" });
    await createTestProduct(prisma, store.id, {
      name: "딸기 생크림",
      productCategoryTypes: [C.BIRTHDAY],
    });
    return new ProductListService(prisma);
  }
  const find = async (service: ProductListService, sortBy: SortBy, search: string) =>
    (
      await service.getProductsForUser(
        plainToInstance(GetProductsRequestDto, { page: 1, limit: 20, sortBy, search }),
      )
    ).data
      .map((p) => p.name)
      .sort();

  it.each([SortBy.LATEST, SortBy.REVIEW_COUNT])(
    "말마다 이름·태그·카테고리 중 하나에 모두 맞으면 나온다 (%s)",
    async (sortBy) => {
      const service = await seed();
      expect(await find(service, sortBy, "빈티지 케이크")).toEqual([
        "빈티지 하트 케이크",
        "초코 도시락",
      ]);
      expect(await find(service, sortBy, "하트 빈티지")).toEqual(["빈티지 하트 케이크"]);
      expect(await find(service, sortBy, "초코 빈티지 케이크")).toEqual(["초코 도시락"]);
      expect(await find(service, sortBy, "생일 딸기케이크")).toEqual(["딸기 생크림"]);
      // 한 글자 말은 낱말 머리에서만 — 소용돌이는 돌이 아니다
      expect(await find(service, sortBy, "돌 케이크")).toEqual(["우리 아기 돌상"]);
      // 한 말이라도 안 맞으면 나오지 않는다
      expect(await find(service, sortBy, "딸기 빈티지")).toEqual([]);
      // 거르는 힘이 없는 말뿐이면 전처럼 친 말 그대로만
      expect(await find(service, sortBy, "주문제작 케이크")).toEqual([]);
      expect(await find(service, sortBy, "케이크")).toEqual(["빈티지 하트 케이크"]);
    },
  );
});

/** 견적 받기 상품(기획 I-01 2026-11-19): 홈 "바로 예약" 줄·당일픽업에서 빠지고, 물결 판단 값을 함께 준다 */
describe("견적 받기 상품 거르기 (integration)", () => {
  async function seed() {
    const prisma = getTestPrisma();
    const seller = await createTestSeller(prisma);
    const store = await createTestStore(prisma, seller.id);
    await createTestProduct(prisma, store.id, {
      name: "예약 당일",
      productCategoryTypes: [C.SAME_DAY_PICKUP],
    });
    await createTestProduct(prisma, store.id, {
      name: "견적 당일",
      productType: "CUSTOM_CAKE",
      orderMethod: "QUOTE",
      productCategoryTypes: [C.SAME_DAY_PICKUP],
    });
    await createTestProduct(prisma, store.id, {
      name: "견적 레터링",
      productType: "CUSTOM_CAKE",
      orderMethod: "QUOTE",
      productCategoryTypes: [C.LETTERING],
    });
    return new ProductListService(prisma);
  }

  const names = (res: { data: { name: string }[] }) => res.data.map((p) => p.name).sort();
  const query = (q: Record<string, unknown>) =>
    plainToInstance(GetProductsRequestDto, { page: 1, limit: 20, sortBy: SortBy.LATEST, ...q });

  it.each([SortBy.LATEST, SortBy.REVIEW_COUNT])(
    "orderMethod=RESERVATION이면 예약 받기 상품만 (%s)",
    async (sortBy) => {
      const service = await seed();
      expect(
        names(await service.getProductsForUser(query({ sortBy, orderMethod: "RESERVATION" }))),
      ).toEqual(["예약 당일"]);
      // 거르지 않으면 견적 받기 상품도 검색·목록에 나온다
      expect(names(await service.getProductsForUser(query({ sortBy })))).toEqual([
        "견적 당일",
        "견적 레터링",
        "예약 당일",
      ]);
    },
  );

  it.each([SortBy.LATEST, SortBy.REVIEW_COUNT])(
    "당일픽업으로 거르면 견적 받기 상품은 빠진다 (%s)",
    async (sortBy) => {
      const service = await seed();
      expect(
        names(
          await service.getProductsForUser(
            query({ sortBy, productCategoryTypes: [C.SAME_DAY_PICKUP] }),
          ),
        ),
      ).toEqual(["예약 당일"]);
    },
  );

  it.each([SortBy.LATEST, SortBy.REVIEW_COUNT])(
    '검색어 "당일픽업"도 손님 목록에서는 견적 받기 상품을 뺀다 (%s)',
    async (sortBy) => {
      const service = await seed();
      expect(
        names(await service.getProductsForUser(query({ sortBy, search: "당일픽업" }))),
      ).toEqual(["예약 당일"]);
    },
  );

  it("사장님 자기 목록은 당일픽업으로 걸러도 견적 받기 상품이 보인다", async () => {
    const prisma = getTestPrisma();
    const service = await seed();
    const product = await prisma.product.findFirstOrThrow({
      where: { name: "견적 당일" },
      select: { store: { select: { sellerId: true } } },
    });
    const user = {
      sub: product.store.sellerId,
      aud: "seller",
      type: "access",
    } as JwtVerifiedPayload;
    const sellerQuery = (q: Record<string, unknown>) =>
      plainToInstance(GetSellerProductsRequestDto, {
        page: 1,
        limit: 20,
        sortBy: SortBy.LATEST,
        ...q,
      });
    for (const sortBy of [SortBy.LATEST, SortBy.REVIEW_COUNT]) {
      expect(
        names(
          await service.getProductsForSeller(
            sellerQuery({ sortBy, productCategoryTypes: [C.SAME_DAY_PICKUP] }),
            user,
          ),
        ),
      ).toEqual(["견적 당일", "예약 당일"]);
    }
  });

  it("사장님 목록에는 상품마다 최근 30일 조회 수가 있고, 손님 목록에는 없다 (기획 I-119)", async () => {
    const prisma = getTestPrisma();
    const service = await seed();
    const product = await prisma.product.findFirstOrThrow({
      where: { name: "예약 당일" },
      select: { id: true, storeId: true, store: { select: { sellerId: true } } },
    });
    const day = 24 * 60 * 60 * 1000;
    await prisma.storeVisit.createMany({
      data: [
        { kind: "PRODUCT_VIEW" as const, daysAgo: 0, slot: 3 },
        { kind: "PRODUCT_VIEW" as const, daysAgo: 28, slot: 2 },
        { kind: "PRODUCT_VIEW" as const, daysAgo: 31, slot: 1 },
        { kind: "REQUEST_START" as const, daysAgo: 0, slot: 3 },
      ].map(({ daysAgo, ...visit }) => ({
        ...visit,
        storeId: product.storeId,
        productId: product.id,
        visitorKey: "visitor",
        createdAt: new Date(Date.now() - daysAgo * day),
      })),
    });
    const user = {
      sub: product.store.sellerId,
      aud: "seller",
      type: "access",
    } as JwtVerifiedPayload;
    const mine = await service.getProductsForSeller(
      plainToInstance(GetSellerProductsRequestDto, { page: 1, limit: 20, sortBy: SortBy.LATEST }),
      user,
    );
    const views = new Map(mine.data.map((p) => [p.name, p.recentViewCount]));
    expect(views.get("예약 당일")).toBe(2);
    expect(views.get("견적 당일")).toBe(0);

    const customer = await service.getProductsForUser(query({ sortBy: SortBy.LATEST }));
    expect(customer.data[0]).not.toHaveProperty("recentViewCount");
  });

  it("응답에 주문 받는 방법과 추가금 여부가 있다", async () => {
    const service = await seed();
    const res = await service.getProductsForUser(query({ search: "견적 레터링" }));
    expect(res.data[0]).toMatchObject({ orderMethod: "QUOTE", hasExtraPrice: expect.any(Boolean) });
  });
});
