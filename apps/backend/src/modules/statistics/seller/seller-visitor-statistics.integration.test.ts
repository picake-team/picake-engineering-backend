import { BadRequestException, ForbiddenException } from "@nestjs/common";
import { describe, expect, it } from "vitest";

import type {
  Prisma,
  StoreVisitKind,
  StoreVisitSource,
} from "@apps/backend/infra/database/prisma/generated/client";
import type { JwtVerifiedPayload } from "@apps/backend/modules/auth/types/auth.types";
import { resetSampleVisits } from "@apps/backend/modules/auth/utils/seller-review-sample.util";
import { SellerVisitorStatisticsService } from "@apps/backend/modules/statistics/seller/services/seller-visitor-statistics.service";
import { storeVisitSlot } from "@apps/backend/modules/store/utils/store-visit.util";
import { getTestPrisma } from "@apps/backend/test/integration/db";
import {
  createTestConsumer,
  createTestOrder,
  createTestProduct,
  createTestSeller,
  createTestStore,
} from "@apps/backend/test/integration/factories";

/** 한국 시각(2027년 1월) */
const kst = (day: string, time = "12:00") => new Date(`2027-01-${day}T${time}:00+09:00`);

/**
 * 방문 통계(기획 I-119, 통계 "손님" 탭). 답을 아는 기록을 넣고 숫자를 모두 맞춰 본다.
 * 고른 기간은 2027-01-11(월)~17(일), 바로 앞 기간은 04~10이다.
 */
describe("SellerVisitorStatisticsService (integration)", () => {
  const WEEK = { startDate: "2027-01-11", endDate: "2027-01-17" };
  const NOW = kst("18", "09:00");

  async function setup() {
    const prisma = getTestPrisma();
    const seller = await createTestSeller(prisma);
    const store = await createTestStore(prisma, seller.id);
    const strawberry = await createTestProduct(prisma, store.id, {
      name: "딸기 케이크",
      createdAt: kst("01"),
    });
    const choco = await createTestProduct(prisma, store.id, {
      name: "초코 케이크",
      createdAt: kst("02"),
    });
    const service = new SellerVisitorStatisticsService(prisma);
    const user = { sub: seller.id } as JwtVerifiedPayload;
    const visit = (
      visitor: string,
      kind: StoreVisitKind,
      at: Date,
      extra: { source?: StoreVisitSource; productId?: string; storeId?: string } = {},
    ) =>
      prisma.storeVisit.create({
        data: {
          storeId: store.id,
          visitorKey: visitor,
          kind,
          slot: storeVisitSlot(at),
          createdAt: at,
          ...extra,
        },
      });
    const overview = (range = WEEK) =>
      service.getOverview({ storeId: store.id, ...range }, user, NOW);
    return { prisma, seller, store, strawberry, choco, service, user, visit, overview };
  }

  /** 손님마다 채팅방 하나에 글을 넣는다 */
  async function setupChat({ prisma, store }: Awaited<ReturnType<typeof setup>>) {
    const shop = await prisma.shop.create({ data: { storeId: store.id, name: store.name } });
    return async (
      messages: [
        sender: Prisma.ChatMessageCreateManyInput["sender"],
        createdAt: Date,
        kind?: Prisma.ChatMessageCreateManyInput["kind"],
      ][],
    ) => {
      const consumer = await createTestConsumer(prisma);
      const thread = await prisma.chatThread.create({
        data: { consumerId: consumer.id, shopId: shop.id },
      });
      await prisma.chatMessage.createMany({
        data: messages.map(([sender, createdAt, kind = "TEXT"], index) => ({
          threadId: thread.id,
          clientId: `m-${index}`,
          sender,
          kind,
          text: "글",
          createdAt,
        })),
      });
    };
  }

  async function seedWeek(t: Awaited<ReturnType<typeof setup>>) {
    const { visit, strawberry, choco } = t;
    // 세기 시작한 날(앞 기간보다 앞)
    await visit("first", "STORE_VIEW", kst("02"));
    // 앞 기간: 두 명. 일요일 밤 11시 55분은 아직 앞 기간이다
    await visit("before-1", "STORE_VIEW", kst("08"));
    await visit("before-2", "PRODUCT_VIEW", kst("10", "23:55"), { productId: choco.id });
    // a: 월요일 0시 10분(UTC로는 일요일)에 홈에서, 수요일 밤에는 보낸 링크로
    await visit("a", "STORE_VIEW", kst("11", "00:10"), { source: "HOME" });
    await visit("a", "PRODUCT_VIEW", kst("11", "00:11"), { productId: strawberry.id });
    await visit("a", "STORE_VIEW", kst("13", "21:00"), { source: "LINK" });
    // b: 수요일 밤에 검색으로 와서 예약까지 보냄(첫 줄은 어디서 왔는지 모름)
    await visit("b", "STORE_VIEW", kst("13", "21:05"));
    await visit("b", "PRODUCT_VIEW", kst("13", "21:06"), {
      productId: strawberry.id,
      source: "SEARCH",
    });
    await visit("b", "REQUEST_START", kst("13", "21:07"));
    await visit("b", "REQUEST_SENT", kst("13", "21:10"));
    // c: 일요일 끝자락에 상품만 봄
    await visit("c", "PRODUCT_VIEW", kst("17", "23:50"), { productId: choco.id });
    await visit("c", "REQUEST_START", kst("17", "23:51"));
    // d: 문의만 누름(방문으로 치지 않는다), 사장님 기기 표시도 세지 않는다
    await visit("d", "INQUIRY_KAKAO", kst("13"));
    await visit("a", "INQUIRY_KAKAO", kst("13", "21:01"));
    await visit("a", "INQUIRY_PHONE", kst("13", "21:02"));
    await visit("owner", "OWN_DEVICE", kst("13"));
    // 기간이 끝난 뒤
    await visit("after", "STORE_VIEW", kst("18", "00:05"));
  }

  it("방문·조회·좋아요·예약 신청과 앞 기간을 한국 날짜로 센다", async () => {
    const t = await setup();
    const { prisma, store, strawberry, choco, overview } = t;
    await seedWeek(t);
    const [one, two] = [await createTestConsumer(prisma), await createTestConsumer(prisma)];
    await prisma.storeLike.create({
      data: { consumerId: one.id, storeId: store.id, createdAt: kst("12") },
    });
    await prisma.productLike.create({
      data: { consumerId: one.id, productId: choco.id, createdAt: kst("13") },
    });
    await prisma.productLike.create({
      data: { consumerId: two.id, productId: strawberry.id, createdAt: kst("09") },
    });
    const refs = { consumerId: one.id, productId: strawberry.id, storeId: store.id };
    await createTestOrder(prisma, refs, { createdAt: kst("13", "21:10") });
    await createTestOrder(prisma, refs, {
      createdAt: kst("14"),
      orderStatus: "CANCEL_COMPLETED",
    });
    await createTestOrder(prisma, refs, { createdAt: kst("09") });
    await createTestOrder(prisma, refs, { createdAt: kst("18", "00:01") });

    const result = await overview();

    expect(result.countedFrom).toBe("2027-01-02");
    expect(result.totals).toEqual({
      visitors: 3,
      productViews: 3,
      newLikes: 2,
      reservations: 2,
    });
    expect(result.previous).toEqual({
      visitors: 2,
      productViews: 1,
      newLikes: 1,
      reservations: 1,
    });
    expect(result.funnel).toEqual({ visitors: 3, productViewers: 3, starters: 2, senders: 1 });
  });

  it("날짜·요일·시간대는 그때 온 사람 수다(같은 사람이 여러 번 봐도 한 명)", async () => {
    const t = await setup();
    await seedWeek(t);
    const result = await t.overview();

    expect(result.chart.unit).toBe("DAY");
    expect(result.chart.points).toEqual([
      { date: "2027-01-11", visitors: 1 },
      { date: "2027-01-12", visitors: 0 },
      { date: "2027-01-13", visitors: 2 },
      { date: "2027-01-14", visitors: 0 },
      { date: "2027-01-15", visitors: 0 },
      { date: "2027-01-16", visitors: 0 },
      { date: "2027-01-17", visitors: 1 },
    ]);
    expect(result.weekdayVisitors.map((day) => [day.label, day.total])).toEqual([
      ["월요일", 1],
      ["화요일", 0],
      ["수요일", 2],
      ["목요일", 0],
      ["금요일", 0],
      ["토요일", 0],
      ["일요일", 1],
    ]);
    expect(result.hourlyVisitors).toHaveLength(24);
    expect(result.hourlyVisitors.filter((hour) => hour.count > 0)).toEqual([
      { hour: 0, count: 1 },
      { hour: 21, count: 2 },
      { hour: 23, count: 1 },
    ]);
  });

  it("어디서 왔는지는 손님마다 한 곳이라 더하면 방문한 손님 수와 같다", async () => {
    const t = await setup();
    await seedWeek(t);
    const { sources, totals } = await t.overview();

    expect(sources.slice(0, 2)).toEqual([
      { source: "LINK", visitors: 1 }, // a: 홈으로 먼저 왔어도 보낸 링크로 온 적이 있다
      { source: "SEARCH", visitors: 1 }, // b
    ]);
    // 그 밖은 0명인 곳보다도 뒤, 늘 맨 끝
    expect(sources.at(-1)).toEqual({ source: "OTHER", visitors: 1 }); // c
    expect(sources).toHaveLength(7);
    expect(sources.reduce((sum, row) => sum + row.visitors, 0)).toBe(totals.visitors);
  });

  it("많이 본 상품은 조회·좋아요 순으로 모든 상품을 0까지 보인다", async () => {
    const t = await setup();
    const { prisma, choco } = t;
    await seedWeek(t);
    const fan = await createTestConsumer(prisma);
    await prisma.productLike.create({
      data: { consumerId: fan.id, productId: choco.id, createdAt: kst("13") },
    });
    const hidden = await createTestProduct(prisma, t.store.id, { name: "아직 아무도 안 본 것" });
    const { topProductsByViews, topProductsByLikes } = await t.overview();

    expect(topProductsByViews.map((p) => [p.productName, p.views])).toEqual([
      ["딸기 케이크", 2],
      ["초코 케이크", 1],
      [hidden.name, 0],
    ]);
    expect(topProductsByLikes[0]).toMatchObject({ productName: "초코 케이크", newLikes: 1 });
  });

  it("문의한 손님과 채팅 답장까지 걸린 시간(가운데 값)", async () => {
    const t = await setup();
    await seedWeek(t);
    const talk = await setupChat(t);
    // 이어 쓴 두 글은 처음 글부터 12분. 답을 못 받은 마지막 글은 시간에 넣지 않는다
    await talk([
      ["CONSUMER", kst("14", "10:00")],
      ["CONSUMER", kst("14", "10:01")],
      ["SHOP", kst("14", "10:12")],
      ["CONSUMER", kst("14", "11:00")],
    ]);
    // 견적 카드도 답이다(30분)
    await talk([
      ["CONSUMER", kst("14", "10:00")],
      ["SHOP", kst("14", "10:30"), "QUOTE"],
    ]);
    // 카드만 보낸 손님은 물어본 것이 아니다
    await talk([["CONSUMER", kst("14", "10:00"), "QUOTE_REQUEST"]]);

    const { inquiries } = await t.overview();
    expect(inquiries).toEqual({
      chat: 2,
      kakao: 2,
      phone: 1,
      instagram: 0,
      chatReplyMinutes: 21,
    });
  });

  it("답장 시간은 새로 말을 건 글부터 하루 안의 답장까지만 잰다(답을 받고 한 인사는 기다린 것이 아니다)", async () => {
    const t = await setup();
    const talk = await setupChat(t);
    // 5분 만에 답을 받고 인사했다. 사장님은 사흘 뒤 다른 일로 글을 보냈고, 그다음 날 새로 물은 것은 15분
    await talk([
      ["CONSUMER", kst("12", "10:00")],
      ["SHOP", kst("12", "10:05")],
      ["CONSUMER", kst("12", "10:06")],
      ["SHOP", kst("15", "10:00")],
      ["CONSUMER", kst("16", "10:00")],
      ["SHOP", kst("16", "10:15")],
    ]);
    // 이틀 뒤에 온 글은 답장으로 보지 않는다
    await talk([
      ["CONSUMER", kst("12", "10:00")],
      ["SHOP", kst("14", "10:00")],
    ]);

    expect((await t.overview()).inquiries).toMatchObject({ chat: 2, chatReplyMinutes: 10 });
  });

  it("아주 먼 날짜는 세지 않고 막는다", async () => {
    const { service, store, user } = await setup();
    const query = { storeId: store.id, startDate: "2027-01-11", endDate: "9999-12-31" };
    await expect(service.getOverview(query, user, NOW)).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.getSummary(query, user)).rejects.toBeInstanceOf(BadRequestException);
  });

  it("기록이 하나도 없어도 모두 0으로 준다", async () => {
    const { overview, strawberry, choco } = await setup();
    const result = await overview();
    expect(result.countedFrom).toBe("2027-01-18"); // 지금
    expect(result.totals).toEqual({ visitors: 0, productViews: 0, newLikes: 0, reservations: 0 });
    expect(result.previous).toEqual({
      visitors: null,
      productViews: null,
      newLikes: 0,
      reservations: 0,
    });
    expect(result.chart.points).toHaveLength(7);
    expect(result.inquiries).toEqual({
      chat: 0,
      kakao: 0,
      phone: 0,
      instagram: 0,
      chatReplyMinutes: null,
    });
    expect(result.topProductsByViews.map((p) => p.productId)).toEqual([choco.id, strawberry.id]);
  });

  it("앞 기간이 세기 시작한 날과 겹치면 견주지 않는다(일부만 센 숫자라서)", async () => {
    const { visit, overview } = await setup();
    await visit("a", "STORE_VIEW", kst("04"));
    expect((await overview()).previous).toMatchObject({ visitors: null, productViews: null });
  });

  it("세기 시작한 날은 실제 스토어끼리 같이 보고, 예시 스토어의 예시 방문은 섞지 않는다", async () => {
    const { prisma, visit, overview, service } = await setup();
    const demoSeller = await createTestSeller(prisma);
    const demo = await createTestStore(prisma, demoSeller.id, { businessNo: "DEMO-STORE" });
    const other = await createTestStore(prisma, (await createTestSeller(prisma)).id);
    await visit("sample-1", "STORE_VIEW", kst("01"), { storeId: demo.id });
    await visit("x", "STORE_VIEW", kst("05"), { storeId: other.id });

    const result = await overview();
    expect(result.countedFrom).toBe("2027-01-05");
    expect(result.totals.visitors).toBe(0); // 다른 스토어 손님은 세지 않는다
    const demoResult = await service.getOverview(
      { storeId: demo.id, ...WEEK },
      { sub: demoSeller.id } as JwtVerifiedPayload,
      NOW,
    );
    expect(demoResult.countedFrom).toBe("2027-01-01");
  });

  it.each(["00:05", "09:00", "23:55"])(
    "예시 스토어를 연 그날(%s)에도 최근 7일을 이전 7일과 견준다",
    async (time) => {
      const { prisma, service } = await setup();
      const seller = await createTestSeller(prisma);
      const demo = await createTestStore(prisma, seller.id, { businessNo: "DEMO-STORE" });
      const product = await createTestProduct(prisma, demo.id);
      const now = kst("18", time);
      await resetSampleVisits(prisma, {
        now,
        storeId: demo.id,
        products: [{ id: product.id, productNumber: product.productNumber }],
      });
      const { totals, previous } = await service.getOverview(
        { storeId: demo.id, startDate: "2027-01-12", endDate: "2027-01-18" },
        { sub: seller.id } as JwtVerifiedPayload,
        now,
      );
      expect(totals.visitors).toBeGreaterThan(0);
      expect(previous.visitors).toBeGreaterThan(0);
      expect(previous.productViews).toBeGreaterThan(0);
    },
  );

  it("31일보다 길면 월요일마다 한 주씩 묶고, 세기 시작한 주부터 보인다", async () => {
    const t = await setup();
    await seedWeek(t);
    const { chart } = await t.overview({ startDate: "2026-10-21", endDate: "2027-01-18" });
    expect(chart).toEqual({
      unit: "WEEK",
      points: [
        { date: "2026-12-28", visitors: 1 }, // 1월 2일이 든 주
        { date: "2027-01-04", visitors: 2 },
        { date: "2027-01-11", visitors: 3 },
        { date: "2027-01-18", visitors: 1 },
      ],
    });
  });

  it("홈 요약은 같은 기간의 개요와 숫자가 같다", async () => {
    const t = await setup();
    await seedWeek(t);
    const { totals } = await t.overview();
    expect(await t.service.getSummary({ storeId: t.store.id, ...WEEK }, t.user)).toEqual({
      visitors: totals.visitors,
      productViews: totals.productViews,
      newLikes: totals.newLikes,
    });
  });

  it("다른 사장님의 스토어는 볼 수 없고, 날짜가 거꾸로면 400이다", async () => {
    const { store, service, user } = await setup();
    const { user: other } = await setup();
    const query = { storeId: store.id, ...WEEK };
    await expect(service.getOverview(query, other)).rejects.toThrow(ForbiddenException);
    await expect(service.getSummary(query, other)).rejects.toThrow(ForbiddenException);
    await expect(service.getSummary({ ...query, startDate: "2027-01-18" }, user)).rejects.toThrow(
      BadRequestException,
    );
  });
});
