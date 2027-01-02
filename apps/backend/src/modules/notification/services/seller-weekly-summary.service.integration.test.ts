import { describe, expect, it, vi } from "vitest";

import {
  NotificationAppSurface,
  type StoreVisitKind,
} from "@apps/backend/infra/database/prisma/generated/client";
import type { JwtVerifiedPayload } from "@apps/backend/modules/auth/types/auth.types";
import type { SellerFcmPushService } from "@apps/backend/modules/fcm/services/seller-fcm-push.service";
import type { NotificationGateway } from "@apps/backend/modules/notification/gateways/notification.gateway";
import { NotificationService } from "@apps/backend/modules/notification/services/notification.service";
import { SellerWeeklySummaryService } from "@apps/backend/modules/notification/services/seller-weekly-summary.service";
import { SellerVisitorStatisticsService } from "@apps/backend/modules/statistics/seller/services/seller-visitor-statistics.service";
import { REVIEW_STORE_BUSINESS_NO } from "@apps/backend/modules/store/constants/store.constants";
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
 * 주간 통계 알림(기획 I-119). 2027-01-18은 월요일이라 지난주는 11일(월)~17일(일)이다.
 * 방문은 1월 5일부터 센 것으로 둔다(지난주를 통째로 셈).
 */
describe("SellerWeeklySummaryService (integration)", () => {
  const MONDAY_10 = kst("18", "10:05");

  function setup() {
    const prisma = getTestPrisma();
    const sendToSeller = vi.fn().mockResolvedValue({ deviceCount: 1 });
    const emitSellerNotification = vi.fn();
    const notifications = new NotificationService(prisma);
    const service = new SellerWeeklySummaryService(
      prisma,
      notifications,
      { emitSellerNotification } as unknown as NotificationGateway,
      { sendToSeller } as unknown as SellerFcmPushService,
    );
    const visit = (
      storeId: string,
      visitorKey: string,
      at: Date,
      kind: StoreVisitKind = "STORE_VIEW",
      productId = "",
    ) =>
      prisma.storeVisit.create({
        data: { storeId, visitorKey, kind, productId, slot: storeVisitSlot(at), createdAt: at },
      });
    const sellerWithStore = async (store: { name?: string; businessNo?: string } = {}) => {
      const seller = await createTestSeller(prisma);
      return { seller, store: await createTestStore(prisma, seller.id, store) };
    };
    /** 방문을 1월 5일부터 셌다고 볼 다른 스토어의 기록 */
    const countedFrom = async (at = kst("05")) => {
      const { store } = await sellerWithStore();
      await visit(store.id, "first", at);
    };
    return {
      prisma,
      notifications,
      service,
      sendToSeller,
      emitSellerNotification,
      visit,
      sellerWithStore,
      countedFrom,
    };
  }

  it("월요일 10시에 지난주 숫자를 알림 목록과 휴대폰으로 한 번 보내고, 통계 화면과 같은 수를 쓴다", async () => {
    const t = setup();
    await t.countedFrom();
    const { seller, store } = await t.sellerWithStore();
    const product = await createTestProduct(t.prisma, store.id);
    const consumer = await createTestConsumer(t.prisma);
    await t.visit(store.id, "a", kst("11", "00:10"));
    await t.visit(store.id, "a", kst("13"), "PRODUCT_VIEW", product.id);
    await t.visit(store.id, "b", kst("17", "23:50"), "PRODUCT_VIEW", product.id);
    await t.visit(store.id, "c", kst("10", "23:59")); // 지지난주
    await t.visit(store.id, "d", kst("18", "00:00")); // 이번 주
    await t.prisma.storeLike.create({
      data: { storeId: store.id, consumerId: consumer.id, createdAt: kst("12") },
    });
    await createTestOrder(
      t.prisma,
      { consumerId: consumer.id, productId: product.id, storeId: store.id },
      { createdAt: kst("14") },
    );

    expect(await t.service.runOnce(MONDAY_10)).toEqual({ sentStores: 1 });

    const copy = {
      title: "지난주 방문한 손님 2명",
      body: "상품 조회 2회 · 새 좋아요 1개 · 예약 신청 1건",
    };
    expect(t.sendToSeller).toHaveBeenCalledTimes(1);
    expect(t.sendToSeller.mock.calls[0][0]).toMatchObject({
      sellerId: seller.id,
      ...copy,
      data: {
        type: "SELLER_WEEKLY_SUMMARY",
        storeId: store.id,
        path: `/stores/${store.id}/statistics/orders?tab=visitors&start=2027-01-11&end=2027-01-17`,
      },
    });
    const list = await t.notifications.listSellerWebForStore({
      userId: seller.id,
      storeId: store.id,
      unreadOnly: true,
      page: 1,
      limit: 20,
    });
    expect(list.items).toEqual([
      expect.objectContaining({ ...copy, category: "STATISTICS", orderId: null, read: false }),
    ]);
    expect(t.emitSellerNotification).toHaveBeenCalledWith(seller.id, list.items[0]);
    expect(await t.notifications.countUnreadSellerWebForStore(seller.id, store.id)).toBe(1);
    await t.notifications.markReadSellerWeb({
      userId: seller.id,
      notificationId: list.items[0].id,
    });
    expect(await t.notifications.countUnreadSellerWebForStore(seller.id, store.id)).toBe(0);

    const { totals } = await new SellerVisitorStatisticsService(t.prisma).getOverview(
      { storeId: store.id, startDate: "2027-01-11", endDate: "2027-01-17" },
      { sub: seller.id } as JwtVerifiedPayload,
      MONDAY_10,
    );
    expect(totals).toEqual({ visitors: 2, productViews: 2, newLikes: 1, reservations: 1 });

    // 5분 뒤 다시 돌아도 또 보내지 않고, 다음 주에는 다시 보낸다(이번 주 손님 한 명)
    expect(await t.service.runOnce(kst("18", "10:10"))).toEqual({ sentStores: 0 });
    await t.service.runOnce(kst("25", "10:00"));
    expect(t.sendToSeller).toHaveBeenCalledTimes(2);
    expect(t.sendToSeller.mock.calls[1][0].title).toBe("지난주 방문한 손님 1명");
  });

  it("월요일 10시부터 13시 전에만 보낸다", async () => {
    const t = setup();
    await t.countedFrom();
    const { store } = await t.sellerWithStore();
    await t.visit(store.id, "a", kst("13"));
    await t.visit(store.id, "a", kst("18", "01:00"));

    for (const at of [
      kst("17", "10:30"), // 일요일
      kst("18", "09:59"),
      kst("18", "13:00"),
      kst("19", "10:30"), // 화요일
    ]) {
      expect(await t.service.runOnce(at)).toEqual({ sentStores: 0 });
    }
    expect(await t.service.runOnce(kst("18", "12:59"))).toEqual({ sentStores: 1 });
  });

  it("방문을 세기 시작한 주는 보내지 않는다(월요일 중간부터 센 주도)", async () => {
    const t = setup();
    await t.countedFrom(kst("11", "09:00"));
    const { store } = await t.sellerWithStore();
    await t.visit(store.id, "a", kst("13"));
    await t.visit(store.id, "a", kst("20"));

    expect(await t.service.runOnce(MONDAY_10)).toEqual({ sentStores: 0 });
    // 통째로 센 다음 주부터
    expect(await t.service.runOnce(kst("25", "10:05"))).toEqual({ sentStores: 1 });
  });

  it("지난주에 온 손님이 없거나, 껐거나, 심사용 가게거나, 정지한 사장님이면 보내지 않는다", async () => {
    const t = setup();
    await t.countedFrom();
    const nobody = await t.sellerWithStore();
    await t.visit(nobody.store.id, "a", kst("09"));
    // 문의만 누른 기기와 사장님 기기 표시는 방문이 아니다
    await t.visit(nobody.store.id, "b", kst("13"), "INQUIRY_PHONE");
    await t.visit(nobody.store.id, "c", kst("13"), "OWN_DEVICE");

    const off = await t.sellerWithStore();
    await t.visit(off.store.id, "a", kst("13"));
    await t.notifications.updatePreferenceSellerWeb(off.seller.id, off.store.id, {
      weeklySummaryEnabled: false,
    });

    const review = await t.sellerWithStore({ businessNo: REVIEW_STORE_BUSINESS_NO });
    await t.visit(review.store.id, "a", kst("13"));

    const suspended = await t.sellerWithStore();
    await t.visit(suspended.store.id, "a", kst("13"));
    await t.prisma.seller.update({
      where: { id: suspended.seller.id },
      data: { isActive: false },
    });

    expect(await t.service.runOnce(MONDAY_10)).toEqual({ sentStores: 0 });
    expect(t.sendToSeller).not.toHaveBeenCalled();
    expect(await t.prisma.userNotification.count()).toBe(0);
  });

  it("알림을 남기다 실패하면 보낸 것으로 적지 않아 다음 번에 다시 보낸다", async () => {
    const t = setup();
    await t.countedFrom();
    const { store } = await t.sellerWithStore();
    await t.visit(store.id, "a", kst("13"));
    vi.spyOn(t.notifications, "createSellerWebStoreNotification").mockRejectedValueOnce(
      new Error("DB가 잠깐 답하지 않음"),
    );

    expect(await t.service.runOnce(MONDAY_10)).toEqual({ sentStores: 0 });
    expect(t.sendToSeller).not.toHaveBeenCalled();
    expect(await t.service.runOnce(kst("18", "10:10"))).toEqual({ sentStores: 1 });
    expect(await t.prisma.userNotification.count()).toBe(1);
  });

  it("스토어가 둘이면 휴대폰 알림 제목에만 스토어 이름을 붙이고, 하나가 실패해도 나머지는 보낸다", async () => {
    const t = setup();
    await t.countedFrom();
    const { seller, store } = await t.sellerWithStore({ name: "첫 스토어" });
    const second = await createTestStore(t.prisma, seller.id, {
      name: "둘째 스토어",
      businessNo: "000-00-00002",
    });
    await t.visit(store.id, "a", kst("13"));
    await t.visit(second.id, "a", kst("13"));
    t.sendToSeller.mockRejectedValueOnce(new Error("알림 서버가 답하지 않음"));

    await t.service.runOnce(MONDAY_10);

    expect(t.sendToSeller.mock.calls.map(([push]) => push.title).sort()).toEqual([
      "[둘째 스토어] 지난주 방문한 손님 1명",
      "[첫 스토어] 지난주 방문한 손님 1명",
    ]);
    const rows = await t.prisma.userNotification.findMany({
      where: { sellerId: seller.id, appSurface: NotificationAppSurface.SELLER_WEB },
    });
    expect(rows.map((row) => row.title)).toEqual([
      "지난주 방문한 손님 1명",
      "지난주 방문한 손님 1명",
    ]);
  });
});
