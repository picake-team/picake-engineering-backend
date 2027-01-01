import { describe, expect, it, vi } from "vitest";
import type { ConfigService } from "@nestjs/config";

import { OrderStatus } from "@apps/backend/modules/order/constants/order.constants";
import { OrderSellerAlimtalkService } from "@apps/backend/modules/order/services/order-seller-alimtalk.service";
import type { SolapiService } from "@apps/backend/modules/solapi/solapi.service";
import {
  DEMO_STORE_BUSINESS_NO,
  REVIEW_STORE_BUSINESS_NO,
} from "@apps/backend/modules/store/constants/store.constants";
import { getTestPrisma } from "@apps/backend/test/integration/db";
import {
  createTestConsumer,
  createTestOrder,
  createTestProduct,
  createTestSeller,
  createTestStore,
} from "@apps/backend/test/integration/factories";

/**
 * 사장님 주문 알림톡(기획 I-38): 앱이 없으면 바로, 있으면 60분 뒤에도 그대로일 때 한 번.
 * 처리한 예약·밤·알림 끔·예시 가게·정지한 사장님에게는 보내지 않는다.
 */
describe("사장님 주문 알림톡 (integration)", () => {
  const MIN = 60 * 1000;
  // 한국 낮 12시
  const NOON = new Date("2027-01-05T03:00:00.000Z");
  const PICKUP = new Date("2027-01-09T05:00:00.000Z"); // 1월 9일(토) 14:00

  async function setup(
    options: {
      status?: OrderStatus;
      minutesAgo?: number;
      store?: Parameters<typeof createTestStore>[2];
      seller?: Parameters<typeof createTestSeller>[1];
      order?: Parameters<typeof createTestOrder>[2];
      device?: boolean;
    } = {},
  ) {
    const prisma = getTestPrisma();
    const seller = await createTestSeller(prisma, options.seller);
    const store = await createTestStore(prisma, seller.id, options.store);
    const product = await createTestProduct(prisma, store.id);
    const consumer = await createTestConsumer(prisma);
    const at = new Date(NOON.getTime() - (options.minutesAgo ?? 1) * MIN);
    const order = await createTestOrder(
      prisma,
      { consumerId: consumer.id, productId: product.id, storeId: store.id },
      {
        orderStatus: options.status ?? OrderStatus.RESERVATION_REQUESTED,
        productName: "무화과 케이크",
        totalPrice: 140000,
        pickupDate: PICKUP,
        createdAt: at,
        updatedAt: at,
        ...options.order,
      },
    );
    if (options.device) {
      await prisma.sellerFcmToken.create({
        data: {
          sellerId: seller.id,
          token: `tok-${order.id}`,
          deviceId: `dev-${order.id}`,
        } as never,
      });
    }
    const sendAlimtalk = vi.fn().mockResolvedValue({ messageId: "m-1" });
    const isAlimtalkTemplateApproved = vi.fn().mockResolvedValue(true);
    const solapi = {
      isAlimtalkEnabled: true,
      isAlimtalkTemplateApproved,
      sendAlimtalk,
    } as unknown as SolapiService;
    const config = { get: () => "https://seller.picakes.test" } as unknown as ConfigService;
    const service = new OrderSellerAlimtalkService(prisma, solapi, config);
    service.templateIds = { NEW_RESERVATION: "T-NEW", DEPOSIT_REPORTED: "T-DEPOSIT" };
    const callsFor = () =>
      sendAlimtalk.mock.calls
        .map((c) => c[0])
        .filter((arg) => arg.variables["#{주문ID}"] === order.id);
    const fresh = () => prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    return {
      prisma,
      seller,
      store,
      order,
      service,
      sendAlimtalk,
      isAlimtalkTemplateApproved,
      callsFor,
      fresh,
    };
  }

  it("앱이 없는 사장님에게 새 예약을 바로 한 번 보낸다", async () => {
    const t = await setup({ order: { totalQuantity: 2 } });
    await t.service.runOnce(NOON);
    expect(t.callsFor()).toEqual([
      {
        to: t.seller.phone,
        templateId: "T-NEW",
        variables: {
          "#{스토어명}": t.store.name,
          "#{주문번호}": t.order.orderNumber,
          "#{상품명}": "무화과 케이크 2개",
          "#{픽업일시}": "1월 9일(토) 14:00",
          "#{결제금액}": "140,000원",
          "#{도메인}": "seller.picakes.test",
          "#{스토어ID}": t.store.id,
          "#{주문ID}": t.order.id,
        },
        disableSms: true,
        purpose: "새 예약 알림(사장님에게)",
      },
    ]);

    await t.service.runOnce(new Date(NOON.getTime() + 5 * MIN));
    expect(t.callsFor()).toHaveLength(1);
  });

  it("보낸 시각을 남기되 주문을 바꾼 시각(updatedAt)은 그대로 둔다", async () => {
    const t = await setup();
    await t.service.runOnce(NOON);
    const saved = await t.fresh();
    expect(saved.sellerRequestAlimtalkAt).toEqual(NOON);
    expect(saved.updatedAt).toEqual(t.order.updatedAt);
  });

  it("손님이 입금 완료를 누르면 입금 알림을 한 번 보낸다(새 예약 알림과 따로)", async () => {
    const t = await setup({
      status: OrderStatus.PAYMENT_COMPLETED,
      order: { sellerRequestAlimtalkAt: new Date(NOON.getTime() - 120 * MIN) },
    });
    await t.service.runOnce(NOON);
    await t.service.runOnce(new Date(NOON.getTime() + 5 * MIN));
    expect(t.callsFor().map((c) => c.templateId)).toEqual(["T-DEPOSIT"]);
    expect((await t.fresh()).sellerDepositAlimtalkAt).toEqual(NOON);
  });

  it("앱 알림을 받는 사장님은 60분이 지나도 그대로일 때만 보낸다", async () => {
    const t = await setup({ device: true, minutesAgo: 59 });
    await t.service.runOnce(NOON);
    expect(t.callsFor()).toHaveLength(0);
    await t.service.runOnce(new Date(NOON.getTime() + 2 * MIN));
    expect(t.callsFor()).toHaveLength(1);
  });

  it("사장님이 이미 처리한 예약은 보내지 않는다", async () => {
    for (const status of [
      OrderStatus.PAYMENT_PENDING,
      OrderStatus.CONFIRMED,
      OrderStatus.CANCEL_COMPLETED,
    ]) {
      const t = await setup({ status });
      await t.service.runOnce(NOON);
      expect(t.callsFor(), status).toHaveLength(0);
    }
  });

  it("밤 9시~아침 8시는 아침까지 미룬다", async () => {
    const night = new Date("2027-01-05T14:00:00.000Z"); // 밤 11시
    const t = await setup({ order: { createdAt: night, updatedAt: night } });
    await t.service.runOnce(new Date(night.getTime() + MIN));
    expect(t.callsFor()).toHaveLength(0);
    await t.service.runOnce(new Date("2027-01-05T23:00:00.000Z")); // 아침 8시
    expect(t.callsFor()).toHaveLength(1);
  });

  it("주문 알림을 끈 스토어, 예시 가게, 정지한 사장님에게는 보내지 않는다", async () => {
    const off = await setup();
    await off.prisma.userNotificationPreference.create({
      data: {
        sellerId: off.seller.id,
        storeId: off.store.id,
        appSurface: "SELLER_WEB",
        orderNotificationsEnabled: false,
      },
    });
    const demo = await setup({ store: { businessNo: DEMO_STORE_BUSINESS_NO } });
    const review = await setup({ store: { businessNo: REVIEW_STORE_BUSINESS_NO } });
    const suspended = await setup({ seller: { isActive: false } });
    for (const t of [off, demo, review, suspended]) {
      await t.service.runOnce(NOON);
      expect(t.callsFor()).toHaveLength(0);
      expect((await t.fresh()).sellerRequestAlimtalkAt).toBeNull();
    }
  });

  it("하루 넘은 신청과 픽업이 지난 신청은 보지 않는다(처음 켤 때 한꺼번에 가지 않게)", async () => {
    const old = await setup({ minutesAgo: 25 * 60 });
    await old.service.runOnce(NOON);
    expect(old.callsFor()).toHaveLength(0);

    const past = await setup({ order: { pickupDate: new Date(NOON.getTime() - MIN) } });
    await past.service.runOnce(NOON);
    expect(past.callsFor()).toHaveLength(0);
  });

  it("보내기에 실패해도 같은 예약으로 거듭 보내지 않는다", async () => {
    const t = await setup();
    t.sendAlimtalk.mockRejectedValue(new Error("솔라피 오류"));
    expect(await t.service.runOnce(NOON)).toBe(0);
    await t.service.runOnce(new Date(NOON.getTime() + 2 * MIN));
    expect(t.callsFor()).toHaveLength(1);
  });

  it("카카오 검수가 끝나기 전에는 기다렸다가, 승인되면 남아 있는 예약부터 보낸다", async () => {
    const t = await setup();
    t.isAlimtalkTemplateApproved.mockResolvedValue(false);
    expect(await t.service.runOnce(NOON)).toBe(0);
    expect(t.isAlimtalkTemplateApproved).toHaveBeenCalledWith("T-NEW", NOON);
    expect(t.callsFor()).toHaveLength(0);
    // 보낸 것으로 적지 않아야 승인된 뒤에 나간다
    expect((await t.fresh()).sellerRequestAlimtalkAt).toBeNull();

    t.isAlimtalkTemplateApproved.mockResolvedValue(true);
    await t.service.runOnce(new Date(NOON.getTime() + 10 * MIN));
    expect(t.callsFor()).toHaveLength(1);
  });

  it("템플릿 ID가 비어 있으면 아무것도 보내지 않는다", async () => {
    const t = await setup();
    t.service.templateIds = { NEW_RESERVATION: "", DEPOSIT_REPORTED: "" };
    expect(await t.service.runOnce(NOON)).toBe(0);
    expect(t.callsFor()).toHaveLength(0);
    expect((await t.fresh()).sellerRequestAlimtalkAt).toBeNull();
  });
});
