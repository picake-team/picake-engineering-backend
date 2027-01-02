import { describe, expect, it, vi } from "vitest";
import { BadRequestException, ConflictException, NotFoundException } from "@nestjs/common";

import { QuoteRequestReadService } from "@apps/backend/modules/quote-request/services/quote-request-read.service";
import { QuoteService } from "@apps/backend/modules/quote-request/services/quote.service";
import { QuoteRequestWriteService } from "@apps/backend/modules/quote-request/services/quote-request-write.service";
import { QuoteRequestCleanupService } from "@apps/backend/modules/quote-request/services/quote-request-cleanup.service";
import { getAllowedUploadUrlPrefixes } from "@apps/backend/modules/upload/utils/upload-url.util";
import type { OpsAlertService } from "@apps/backend/modules/ops-alert/ops-alert.service";
import type { CreateQuoteRequestDto } from "@apps/backend/modules/quote-request/dto/quote-request.dto";
import { getTestPrisma } from "@apps/backend/test/integration/db";
import {
  createTestConsumer,
  createTestProduct,
  createTestSeller,
  createTestStore,
} from "@apps/backend/test/integration/factories";

/**
 * 견적 요청(기획 I-46 1단계 ①)을 실제 Postgres로 확인한다:
 * 요청서 저장(마감 계산·가게 스냅샷·크기·예산), 운영자 알림 호출, 막는 경우, 진행 중/지난 요청 탭, 닫기, 관리자 목록.
 * 기준 시각: 2026-12-20 10:00 KST
 */
describe("견적 요청 (integration)", () => {
  const NOW = new Date("2026-12-20T10:00:00+09:00");
  const kst = (s: string) => new Date(`${s}+09:00`);

  function build() {
    const prisma = getTestPrisma();
    const notifyWith = vi.fn().mockResolvedValue(true);
    const opsAlert = { notifyWith } as unknown as OpsAlertService;
    return {
      prisma,
      write: new QuoteRequestWriteService(prisma, opsAlert, {
        sendNewRequestToApps: vi.fn().mockResolvedValue(undefined),
        retireRequestCards: vi.fn().mockResolvedValue(undefined),
      } as unknown as QuoteService),
      read: new QuoteRequestReadService(prisma),
      notifyWith,
    };
  }

  const baseDto = (overrides: Partial<CreateQuoteRequestDto> = {}): CreateQuoteRequestDto => ({
    pickupDate: "2026-12-24",
    areaName: "연남동",
    areaSido: "서울",
    areaLatitude: 37.5662,
    areaLongitude: 126.9246,
    distanceKm: 3,
    description: "하늘색 곰돌이 케이크, 레터링 '생일 축하해'",
    size: "NO1",
    quantity: 1,
    creams: ["FRESH_CREAM"],
    budgetMin: 30000,
    budgetMax: 50000,
    entry: "HOME",
    ...overrides,
  });

  it("요청서를 저장하고 견적 마감(픽업 1시간 전)을 정하고 운영자에게 알린다", async () => {
    const { prisma, write, read, notifyWith } = build();
    const consumer = await createTestConsumer(prisma);
    const seller = await createTestSeller(prisma);
    const store = await createTestStore(prisma, seller.id, {
      name: "피케이크 연남점",
      roadAddress: "서울 마포구 연남로 1",
    });

    const res = await write.createForConsumer(
      consumer.id,
      baseDto({
        pickupHourFrom: 14,
        pickupHourTo: 17,
        stores: [
          { storeId: store.id },
          { kakaoPlaceId: "12345", name: "구름베이커리", address: "서울 마포구 동교로 2" },
        ],
      }),
      NOW,
    );

    expect(res.pickupStartAt).toEqual(kst("2026-12-24T14:00:00"));
    expect(res.deadlineAt).toEqual(kst("2026-12-24T13:00:00"));
    expect(notifyWith).toHaveBeenCalledTimes(1);
    expect(notifyWith).toHaveBeenCalledWith("quote-request-new", expect.any(Function));

    const detail = await read.getForConsumer(consumer.id, res.id, NOW);
    expect(detail.status).toBe("OPEN");
    expect(detail.summary).toEqual({
      pickup: "12월 24일(목) 오후 2시~5시",
      area: "연남동 3km 안",
      cake: "1호 케이크 · 생크림",
      budget: "3만~5만원",
      deadline: "12월 24일(목) 오후 1시",
    });
    expect(detail.stores.map((s) => [s.name, s.isPicakeStore])).toEqual([
      ["피케이크 연남점", true],
      ["구름베이커리", false],
    ]);
    expect(detail.stores[0].address).toBe("서울 마포구 연남로 1");
  });

  it("예산: 까지·범위·이상·안 정함을 그대로 저장한다(10만원이 끝이던 막대에서 바뀜, 2027-01-02)", async () => {
    const { prisma, write, read } = build();
    const consumer = await createTestConsumer(prisma);
    const cases = [
      // 예전 화면: 막대 오른쪽 끝(10만원+)이면 최대를 보내지 않는다
      [{ budgetMin: 80000, budgetMax: undefined }, "8만원 이상"],
      [{ budgetMin: 70000, budgetMax: 100000 }, "7만~10만원"],
      [{ budgetMin: undefined, budgetMax: 200000 }, "20만원까지"],
      [{ budgetMin: 500000, budgetMax: undefined }, "50만원 이상"],
      [{ budgetMin: undefined, budgetMax: undefined }, "안 정했어요"],
    ] as const;
    for (const [budget, label] of cases) {
      const res = await write.createForConsumer(consumer.id, baseDto(budget), NOW);
      const detail = await read.getForConsumer(consumer.id, res.id, NOW);
      expect(detail.summary.budget).toBe(label);
      expect(detail.budgetMin).toBe(budget.budgetMin ?? null);
      expect(detail.budgetMax).toBe(budget.budgetMax ?? null);
      await write.closeForConsumer(consumer.id, res.id, NOW);
    }
  });

  it("'이 가게에만'은 동네 없이 가게 하나로 저장한다", async () => {
    const { prisma, write, read } = build();
    const consumer = await createTestConsumer(prisma);
    const res = await write.createForConsumer(
      consumer.id,
      baseDto({
        onlyDesignatedStores: true,
        stores: [{ kakaoPlaceId: "999", name: "달빛케이크" }],
      }),
      NOW,
    );
    const detail = await read.getForConsumer(consumer.id, res.id, NOW);
    expect(detail.onlyDesignatedStores).toBe(true);
    expect(detail.areaName).toBeNull();
    expect(detail.summary.area).toBe("달빛케이크에만");

    await expect(
      write.createForConsumer(
        consumer.id,
        baseDto({ onlyDesignatedStores: true, stores: [] }),
        NOW,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it("상품 화면에서 연 요청(I-01): 그 가게에만, 상품 번호·들어온 곳을 남기고 상품 사진은 업로드 주소가 아니어도 넣는다", async () => {
    const { prisma, write } = build();
    const consumer = await createTestConsumer(prisma);
    const seller = await createTestSeller(prisma);
    const store = await createTestStore(prisma, seller.id, { name: "달빛케이크" });
    // 한 사장님의 가게는 사업자번호가 겹치면 안 되므로 다른 가게는 사장님을 따로 만든다
    const otherStore = await createTestStore(prisma, (await createTestSeller(prisma)).id, {
      name: "다른 가게",
    });
    // 네이버에서 가져온 상품처럼 업로드 주소가 아닌 사진
    const productImage = "https://shop-phinf.pstatic.net/test/wreath.jpg";
    const product = await createTestProduct(prisma, store.id, {
      name: "리스 레터링",
      productType: "CUSTOM_CAKE",
      orderMethod: "QUOTE",
      images: [productImage],
    });

    const res = await write.createForConsumer(
      consumer.id,
      baseDto({
        entry: undefined,
        onlyDesignatedStores: true,
        stores: [{ storeId: store.id }],
        productId: product.id,
        photoUrls: [productImage],
      }),
      NOW,
    );
    const saved = await prisma.quoteRequest.findUniqueOrThrow({ where: { id: res.id } });
    expect(saved).toMatchObject({
      productId: product.id,
      entry: "PRODUCT",
      photoUrls: [productImage],
      onlyDesignatedStores: true,
    });

    // AI가 채워 준 주소(I-110)로 왔으면 상품이 있어도 들어온 곳은 AI
    const fromAi = await write.createForConsumer(
      consumer.id,
      baseDto({
        entry: "AI" as never,
        onlyDesignatedStores: true,
        stores: [{ storeId: store.id }],
        productId: product.id,
        photoUrls: [productImage],
      }),
      NOW,
    );
    expect(await prisma.quoteRequest.findUniqueOrThrow({ where: { id: fromAi.id } })).toMatchObject(
      { productId: product.id, entry: "AI" },
    );

    // 다른 가게에 보내거나 "이 가게에만"이 아니면 상품을 받지 않는다
    await expect(
      write.createForConsumer(
        consumer.id,
        baseDto({
          onlyDesignatedStores: true,
          stores: [{ storeId: otherStore.id }],
          productId: product.id,
        }),
        NOW,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      write.createForConsumer(
        consumer.id,
        baseDto({ stores: [{ storeId: store.id }], productId: product.id }),
        NOW,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    // 근처 가게에도 묻는 요청서에 이어 쓰기로 그 가게·상품 사진을 더하면 상품 번호는 빠지지만,
    // 받는 가게의 상품 사진이면 그대로 보낼 수 있다. 상품 없이 들어온 곳만 PRODUCT로 오면 비운다(숫자가 섞이지 않게)
    const merged = await write.createForConsumer(
      consumer.id,
      baseDto({
        entry: "PRODUCT" as never,
        stores: [{ storeId: store.id }, { storeId: otherStore.id }],
        photoUrls: [productImage],
      }),
      NOW,
    );
    expect(await prisma.quoteRequest.findUniqueOrThrow({ where: { id: merged.id } })).toMatchObject(
      { productId: null, entry: null, photoUrls: [productImage] },
    );
    // 받는 가게의 상품이 아닌 바깥 사진은 막는다
    await expect(
      write.createForConsumer(
        consumer.id,
        baseDto({
          stores: [{ storeId: otherStore.id }],
          photoUrls: [productImage],
        }),
        NOW,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  describe("상품 크기(2027-01-02)", () => {
    const ENABLE = "ENABLE";
    const SIZES = [
      { id: "s_lunch", visible: ENABLE, displayName: "도시락", lengthCm: 10, price: 0 },
      { id: "s_no1", visible: ENABLE, displayName: "1호", lengthCm: 15, price: 15000 },
      {
        id: "s_tier",
        visible: ENABLE,
        displayName: "3호",
        topDisplayName: "1호",
        lengthCm: 21,
        price: 60000,
        description: "디자인 포함",
      },
      { id: "s_hidden", visible: "DISABLE", displayName: "2호", lengthCm: 18, price: 30000 },
    ];

    async function setup() {
      const t = build();
      const consumer = await createTestConsumer(t.prisma);
      const seller = await createTestSeller(t.prisma);
      const store = await createTestStore(t.prisma, seller.id, { name: "달빛케이크" });
      const product = await createTestProduct(t.prisma, store.id, {
        name: "달력 레터링 케이크",
        productType: "CUSTOM_CAKE",
        orderMethod: "QUOTE",
        originalPrice: 25000,
        salePrice: 25000,
        cakeSizeOptions: SIZES,
      });
      const dto = (over: Partial<CreateQuoteRequestDto>) =>
        baseDto({
          onlyDesignatedStores: true,
          stores: [{ storeId: store.id }],
          productId: product.id,
          size: undefined,
          creams: undefined,
          budgetMin: undefined,
          budgetMax: undefined,
          ...over,
        });
      const send = (over: Partial<CreateQuoteRequestDto>) =>
        t.write.createForConsumer(consumer.id, dto(over), NOW);
      return { ...t, consumer, store, product, send };
    }

    it("사장님이 적은 크기: 이름·값(판매가 + 추가금)을 보낼 때 그대로 남기고, 뒤에 상품을 고쳐도 바뀌지 않는다", async () => {
      const t = await setup();
      const one = await t.send({ productSizeId: "s_no1" });
      const tier = await t.send({ productSizeId: "s_tier", budgetMin: 100000, budgetMax: 150000 });
      const saved = await t.prisma.quoteRequest.findUniqueOrThrow({ where: { id: one.id } });
      expect(saved).toMatchObject({
        productName: "달력 레터링 케이크",
        productPrice: 25000,
        size: null,
        productSizeId: "s_no1",
        productSizeLabel: "1호",
        productSizePrice: 40000,
        sizeText: null,
        budgetMin: null,
        budgetMax: null,
      });

      await t.prisma.product.update({
        where: { id: t.product.id },
        data: { name: "새 이름", salePrice: 24000, cakeSizeOptions: [] },
      });
      const a = await t.read.getForConsumer(t.consumer.id, one.id, NOW);
      expect(a.summary).toMatchObject({
        cake: "달력 레터링 케이크 · 1호",
        budget: "안 정했어요",
        area: "달빛케이크에만",
      });
      expect(a.size).toBeNull();
      const b = await t.read.getForConsumer(t.consumer.id, tier.id, NOW);
      expect(b.summary).toMatchObject({
        cake: "달력 레터링 케이크 · 2단 (아래 3호 + 위 1호)",
        budget: "10만~15만원",
      });
    });

    it("다른 크기: 적은 글을 한 줄로 다듬어 저장하고, 이름에는 '다른 크기'로만 보인다", async () => {
      const t = await setup();
      const res = await t.send({ sizeText: "  3호,\n 15명쯤   먹어요 " });
      const detail = await t.read.getForConsumer(t.consumer.id, res.id, NOW);
      expect(detail.sizeText).toBe("3호, 15명쯤 먹어요");
      expect(detail.summary.cake).toBe("달력 레터링 케이크 · 다른 크기");
      expect((await t.read.getForAdmin(res.id, NOW)).sizeText).toBe("3호, 15명쯤 먹어요");
    });

    it("크기를 안 적은 예전 상품·예전 화면은 정해 둔 여섯 칸으로도 보낼 수 있다", async () => {
      const t = await setup();
      const res = await t.send({ size: "NO2", budgetMin: 30000, budgetMax: 50000 });
      const detail = await t.read.getForConsumer(t.consumer.id, res.id, NOW);
      expect(detail.summary.cake).toBe("달력 레터링 케이크 · 2호");
      expect(detail.size).toBe("NO2");
    });

    it("막는 경우: 크기 없음·두 개, 숨긴 크기·없는 크기, 상품 없이 상품 크기", async () => {
      const t = await setup();
      await expect(t.send({})).rejects.toThrow("케이크 크기를 골라 주세요.");
      await expect(t.send({ sizeText: "   " })).rejects.toThrow("케이크 크기를 골라 주세요.");
      await expect(t.send({ size: "NO1", productSizeId: "s_no1" })).rejects.toThrow(
        "케이크 크기를 골라 주세요.",
      );
      for (const productSizeId of ["s_hidden", "s_gone"]) {
        await expect(t.send({ productSizeId })).rejects.toThrow("사장님이 크기를 바꿨어요.");
      }
      await expect(t.send({ productId: undefined, productSizeId: "s_no1" })).rejects.toThrow(
        "상품 정보가 맞지 않아요.",
      );
      expect(await t.prisma.quoteRequest.count()).toBe(0);
    });

    it("쓰는 사이 사장님이 같은 크기 칸의 이름·값을 바꾸면 그대로 저장하지 않고 다시 확인하게 한다", async () => {
      const t = await setup();
      const { optionsVersion } = await t.prisma.product.update({
        where: { id: t.product.id },
        data: {
          cakeSizeOptions: [{ ...SIZES[1], displayName: "2호", price: 30000 }],
          optionsVersion: { increment: 1 },
        },
      });
      await expect(
        t.send({ productSizeId: "s_no1", productOptionsVersion: optionsVersion - 1 }),
      ).rejects.toThrow("사장님이 상품 내용을 바꿨어요.");
      expect(await t.prisma.quoteRequest.count()).toBe(0);

      await t.send({ productSizeId: "s_no1", productOptionsVersion: optionsVersion });
      await t.send({ productSizeId: "s_no1" });
      expect(await t.prisma.quoteRequest.count()).toBe(2);
    });

    it("아주 비싼 상품도 저장된다(값 칸의 한도를 넘기지 않음)", async () => {
      const t = await setup();
      await t.prisma.product.update({
        where: { id: t.product.id },
        data: {
          originalPrice: 2_147_483_647,
          salePrice: 2_147_483_647,
          cakeSizeOptions: [{ ...SIZES[1], price: 10_000.5 }],
        },
      });
      const res = await t.send({ productSizeId: "s_no1", budgetMin: 10_000_000 });
      expect(
        await t.prisma.quoteRequest.findUniqueOrThrow({ where: { id: res.id } }),
      ).toMatchObject({ productPrice: 2_147_483_647, productSizePrice: 2_147_483_647 });
    });
  });

  it("막는 경우: 3시간 안, 사진·설명 없음, 동네 없음, 예산 단위, 같은 가게 두 번, 없는 가게", async () => {
    const { prisma, write } = build();
    const consumer = await createTestConsumer(prisma);
    const cases: Partial<CreateQuoteRequestDto>[] = [
      { pickupDate: "2026-12-20", pickupHourFrom: 12, pickupHourTo: 13 },
      { description: "   ", photoUrls: [] },
      { areaName: undefined },
      { areaLatitude: null as unknown as number },
      { distanceKm: undefined },
      { distanceKm: undefined, wholeSido: true, areaSido: undefined },
      { budgetMin: 35000 },
      { budgetMin: 50000, budgetMax: 30000 },
      { budgetMin: 0 },
      { budgetMin: undefined, budgetMax: 10_010_000 },
      { size: undefined },
      {
        stores: [
          { kakaoPlaceId: "1", name: "A" },
          { kakaoPlaceId: "1", name: "A" },
        ],
      },
      { stores: [{ storeId: "없는-가게" }] },
      { stores: [{ kakaoPlaceId: "1" }] },
      { photoUrls: ["http://example.com/a.jpg"] },
    ];
    for (const c of cases) {
      await expect(write.createForConsumer(consumer.id, baseDto(c), NOW)).rejects.toBeInstanceOf(
        BadRequestException,
      );
    }
    expect(await prisma.quoteRequest.count()).toBe(0);
  });

  it("정지·탈퇴한 사장님 가게는 '지금은 이 가게에 예약할 수 없어요.'로 막고, 없는 가게는 찾을 수 없다고 한다(P-91, 12-23)", async () => {
    const { prisma, write } = build();
    const consumer = await createTestConsumer(prisma);
    const suspended = await createTestSeller(prisma, { isActive: false });
    const suspendedStore = await createTestStore(prisma, suspended.id, { name: "정지 가게" });

    await expect(
      write.createForConsumer(
        consumer.id,
        baseDto({ stores: [{ storeId: suspendedStore.id }] }),
        NOW,
      ),
    ).rejects.toThrow("지금은 이 가게에 예약할 수 없어요.");
    await expect(
      write.createForConsumer(consumer.id, baseDto({ stores: [{ storeId: "없는-가게" }] }), NOW),
    ).rejects.toThrow("물어볼 가게 중 찾을 수 없는 가게가 있어요.");
    expect(await prisma.quoteRequest.count({ where: { consumerId: consumer.id } })).toBe(0);
  });

  it("채팅에서 차단한 가게는 물어볼 가게로 넣을 수 없다(그 가게는 견적을 보낼 수 없어서, 12-22 둘째 검토)", async () => {
    const { prisma, write } = build();
    const consumer = await createTestConsumer(prisma);
    const seller = await createTestSeller(prisma);
    const store = await createTestStore(prisma, seller.id, { name: "구름베이커리" });
    const shop = await prisma.shop.create({ data: { storeId: store.id, name: store.name } });
    await prisma.chatThread.create({
      data: { consumerId: consumer.id, shopId: shop.id, blockedByConsumerAt: new Date() },
    });

    await expect(
      write.createForConsumer(consumer.id, baseDto({ stores: [{ storeId: store.id }] }), NOW),
    ).rejects.toThrow("차단한 가게에는 견적을 요청할 수 없어요.");
    expect(await prisma.quoteRequest.count({ where: { consumerId: consumer.id } })).toBe(0);
  });

  it("진행 중인 요청은 5개까지", async () => {
    const { prisma, write } = build();
    const consumer = await createTestConsumer(prisma);
    for (let i = 0; i < 5; i += 1) await write.createForConsumer(consumer.id, baseDto(), NOW);
    await expect(write.createForConsumer(consumer.id, baseDto(), NOW)).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it("진행 중 / 지난 요청 탭: 마감이 지나면 지난 요청(마감), 닫으면 지난 요청", async () => {
    const { prisma, write, read } = build();
    const consumer = await createTestConsumer(prisma);
    const soon = await write.createForConsumer(
      consumer.id,
      baseDto({ pickupDate: "2026-12-21" }),
      NOW,
    );
    const later = await write.createForConsumer(
      consumer.id,
      baseDto({ pickupDate: "2026-12-24" }),
      NOW,
    );
    const toClose = await write.createForConsumer(
      consumer.id,
      baseDto({ pickupDate: "2026-12-25" }),
      NOW,
    );

    await write.closeForConsumer(consumer.id, toClose.id, NOW);
    await expect(write.closeForConsumer(consumer.id, toClose.id, NOW)).rejects.toBeInstanceOf(
      BadRequestException,
    );

    // 12-21 0시 픽업 → 12-20 밤 11시 마감. 12-21 낮에는 마감이 지났다
    const after = kst("2026-12-21T12:00:00");
    const ongoing = await read.listForConsumer(consumer.id, { tab: "ONGOING" }, after);
    expect(ongoing.data.map((d) => d.id)).toEqual([later.id]);
    expect(ongoing.counts).toEqual({ ongoing: 1, past: 2 });

    const past = await read.listForConsumer(consumer.id, { tab: "PAST" }, after);
    const byId = new Map(past.data.map((d) => [d.id, d]));
    expect(byId.get(soon.id)).toMatchObject({ status: "CLOSED", closeReason: "EXPIRED" });
    expect(byId.get(toClose.id)).toMatchObject({ status: "CLOSED", closeReason: "CONSUMER" });

    // 마감이 지난 요청은 닫을 수 없다
    await expect(write.closeForConsumer(consumer.id, soon.id, after)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it("다른 손님의 요청은 볼 수도 닫을 수도 없다", async () => {
    const { prisma, write, read } = build();
    const owner = await createTestConsumer(prisma);
    const other = await createTestConsumer(prisma);
    const res = await write.createForConsumer(owner.id, baseDto(), NOW);
    await expect(read.getForConsumer(other.id, res.id, NOW)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(write.closeForConsumer(other.id, res.id, NOW)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it("관리자 목록: 견적 받는 중은 마감이 가까운 순, 마감 탭에는 마감이 지난 요청도", async () => {
    const { prisma, write, read } = build();
    const consumer = await createTestConsumer(prisma, { nickname: "케이크러버" });
    const a = await write.createForConsumer(
      consumer.id,
      baseDto({ pickupDate: "2026-12-24" }),
      NOW,
    );
    const b = await write.createForConsumer(
      consumer.id,
      baseDto({ pickupDate: "2026-12-21" }),
      NOW,
    );
    const c = await write.createForConsumer(
      consumer.id,
      baseDto({ pickupDate: "2026-12-22", areaFullName: " 서울 마포구 연남동 " }),
      NOW,
    );

    const open = await read.listForAdmin({ status: "OPEN" }, NOW);
    expect(open.data.map((d) => d.id)).toEqual([b.id, c.id, a.id]);

    const afterB = kst("2026-12-21T09:00:00");
    const closed = await read.listForAdmin({ status: "CLOSED" }, afterB);
    expect(closed.data.map((d) => d.id)).toEqual([b.id]);

    const detail = await read.getForAdmin(a.id, NOW);
    expect(detail.consumer.nickname).toBe("케이크러버");
    expect(detail.entry).toBe("HOME");
    expect(detail.areaLatitude).toBeCloseTo(37.5662);
    // 같은 이름의 동이 여러 곳이라 운영자에게는 시·군·구까지(전체 이름이 없는 예전 요청은 시·도 + 동)
    expect(detail.areaFullName).toBeNull();
    expect(detail.summary.area).toBe("서울 연남동 3km 안");
    const withFull = await read.getForAdmin(c.id, NOW);
    expect(withFull.areaFullName).toBe("서울 마포구 연남동");
    expect(withFull.summary.area).toBe("서울 마포구 연남동 3km 안");
    expect(open.data.find((d) => d.id === c.id)?.summary.area).toBe("서울 마포구 연남동 3km 안");
  });
  it("디자인 모음 사진 정보(I-112): 따를 것을 정리해 저장하고, 고른 디자인 ID를 남긴다", async () => {
    const prefix = getAllowedUploadUrlPrefixes()[0] ?? "https://cdn.example.com/";
    const photos = [`${prefix}uploads/a.jpg`, `${prefix}uploads/b.jpg`, `${prefix}uploads/c.jpg`];
    const { prisma, write, read, notifyWith } = build();
    const consumer = await createTestConsumer(prisma);

    const res = await write.createForConsumer(
      consumer.id,
      baseDto({
        entry: "DESIGN",
        photoUrls: photos,
        photoDetails: [
          { designId: "bento-heart-lettering", parts: ["LETTERING", "DECORATION", "LETTERING"] },
          { designId: null, parts: ["ALL"] },
          { designId: "bento-heart-lettering", parts: ["COLOR", "ALL"] },
        ],
      }),
      NOW,
    );

    const expected = [
      { designId: "bento-heart-lettering", parts: ["DECORATION", "LETTERING"] },
      { designId: null, parts: ["ALL"] },
      { designId: "bento-heart-lettering", parts: ["ALL"] },
    ];
    const saved = await prisma.quoteRequest.findUniqueOrThrow({ where: { id: res.id } });
    expect(saved.photoDetails).toEqual(expected);
    expect(saved.designIds).toEqual(["bento-heart-lettering"]);
    expect(saved.entry).toBe("DESIGN");

    const detail = await read.getForConsumer(consumer.id, res.id, NOW);
    expect(detail.photoUrls).toEqual(photos);
    expect(detail.photoDetails).toEqual(expected);
    expect(detail.designIds).toEqual(["bento-heart-lettering"]);
    const admin = await read.getForAdmin(res.id, NOW);
    expect(admin.photoDetails).toEqual(expected);
    expect(admin.designIds).toEqual(["bento-heart-lettering"]);
    // 운영자 알림 글에도 사진 정보가 있다(디스코드 "디자인 모음 n장")
    expect(JSON.stringify(notifyWith.mock.calls[0][1]({}))).toContain("디자인 모음");
  });

  it("사진 정보 없이 보내면 사진마다 손님 사진·전체, 사진과 개수가 다르면 막는다", async () => {
    const prefix = getAllowedUploadUrlPrefixes()[0] ?? "https://cdn.example.com/";
    const photos = [`${prefix}uploads/a.jpg`, `${prefix}uploads/b.jpg`];
    const { prisma, write, read } = build();
    const consumer = await createTestConsumer(prisma);

    const res = await write.createForConsumer(consumer.id, baseDto({ photoUrls: photos }), NOW);
    const saved = await prisma.quoteRequest.findUniqueOrThrow({ where: { id: res.id } });
    expect(saved.photoDetails).toEqual([
      { designId: null, parts: ["ALL"] },
      { designId: null, parts: ["ALL"] },
    ]);
    expect(saved.designIds).toEqual([]);

    const noPhoto = await write.createForConsumer(consumer.id, baseDto(), NOW);
    expect((await read.getForConsumer(consumer.id, noPhoto.id, NOW)).photoDetails).toEqual([]);

    for (const photoDetails of [
      [{ designId: "a", parts: ["ALL"] }],
      [],
      [
        { designId: null, parts: ["ALL"] },
        { designId: null, parts: ["ALL"] },
        { designId: null, parts: ["ALL"] },
      ],
    ] as CreateQuoteRequestDto["photoDetails"][]) {
      await expect(
        write.createForConsumer(consumer.id, baseDto({ photoUrls: photos, photoDetails }), NOW),
      ).rejects.toThrow("사진 정보가 맞지 않아요. 다시 시도해 주세요.");
    }
    await expect(
      write.createForConsumer(
        consumer.id,
        baseDto({ photoDetails: [{ designId: "a", parts: ["ALL"] }] }),
        NOW,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(await prisma.quoteRequest.count()).toBe(2);
  });

  it("사진 정보가 생기기 전 요청은 읽을 때 사진마다 손님 사진·전체로 본다", async () => {
    const { prisma, write, read } = build();
    const consumer = await createTestConsumer(prisma);
    const res = await write.createForConsumer(consumer.id, baseDto(), NOW);
    // 마이그레이션 전 행처럼: 사진은 있고 photo_details는 기본값 []
    await prisma.quoteRequest.update({
      where: { id: res.id },
      data: {
        photoUrls: ["https://example.com/a.jpg", "https://example.com/b.jpg"],
        photoDetails: [],
      },
    });
    const detail = await read.getForConsumer(consumer.id, res.id, NOW);
    expect(detail.photoDetails).toEqual([
      { designId: null, parts: ["ALL"] },
      { designId: null, parts: ["ALL"] },
    ]);
    expect(detail.designIds).toEqual([]);
    const admin = await read.getForAdmin(res.id, NOW);
    expect(admin.photoDetails).toHaveLength(2);
  });

  it("탈퇴하면 그 손님의 견적 요청(물어볼 가게 포함)과 참고 사진을 지운다", async () => {
    // 업로드 API가 발급한 주소만 받으므로 지금 환경의 업로드 주소 모양으로 만든다
    const photo = `${getAllowedUploadUrlPrefixes()[0] ?? "https://cdn.example.com/"}uploads/a.jpg`;
    const { prisma, write } = build();
    const leaving = await createTestConsumer(prisma);
    const staying = await createTestConsumer(prisma);
    await write.createForConsumer(
      leaving.id,
      baseDto({
        photoUrls: [photo],
        stores: [{ kakaoPlaceId: "9", name: "가게" }],
      }),
      NOW,
    );
    await write.createForConsumer(leaving.id, baseDto({ pickupDate: "2026-12-25" }), NOW);
    await write.createForConsumer(staying.id, baseDto(), NOW);

    // 사진 파일은 탈퇴를 저장한 뒤 지우므로(AuthWithdrawService) 여기서는 주소만 돌려준다
    const result = await new QuoteRequestCleanupService(prisma).deleteAllForConsumer(leaving.id);

    expect(result).toEqual({ requests: 2, photoUrls: [photo] });
    expect(await prisma.quoteRequest.count({ where: { consumerId: leaving.id } })).toBe(0);
    expect(await prisma.quoteRequestStore.count()).toBe(0);
    expect(await prisma.quoteRequest.count({ where: { consumerId: staying.id } })).toBe(1);
  });

  it("응답을 놓치고 같은 보내기 번호로 다시 보내면 앞에 만든 요청을 돌려주고, 운영 알림도 한 번만 간다(12-23 검토)", async () => {
    const { prisma, write, notifyWith } = build();
    const consumer = await createTestConsumer(prisma);
    const other = await createTestConsumer(prisma);
    const dto = baseDto({ clientRequestId: "r1797984575510abcd" });

    const first = await write.createForConsumer(consumer.id, dto, NOW);
    const again = await write.createForConsumer(consumer.id, dto, NOW);
    expect(again).toEqual({
      id: first.id,
      pickupStartAt: first.pickupStartAt,
      deadlineAt: first.deadlineAt,
    });
    expect(await prisma.quoteRequest.count({ where: { consumerId: consumer.id } })).toBe(1);
    expect(notifyWith).toHaveBeenCalledTimes(1);

    // 동시에 두 번 눌려도 하나, 다른 손님이 우연히 같은 번호를 써도 따로, 번호가 없으면(예전 화면) 그대로 따로
    const twice = { ...dto, clientRequestId: "r1797984575511abcd" };
    const [a, b] = await Promise.all([
      write.createForConsumer(consumer.id, twice, NOW),
      write.createForConsumer(consumer.id, twice, NOW),
    ]);
    expect(a.id).toBe(b.id);
    expect((await write.createForConsumer(other.id, dto, NOW)).id).not.toBe(first.id);
    await write.createForConsumer(other.id, baseDto(), NOW);
    await write.createForConsumer(other.id, baseDto(), NOW);
    expect(await prisma.quoteRequest.count({ where: { consumerId: other.id } })).toBe(3);
  });
});
