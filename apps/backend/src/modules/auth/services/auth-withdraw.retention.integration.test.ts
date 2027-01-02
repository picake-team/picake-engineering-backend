import { describe, expect, it, vi } from "vitest";

import { AuthWithdrawService } from "@apps/backend/modules/auth/services/auth-withdraw.service";
import { AUDIENCE } from "@apps/backend/modules/auth/constants/auth.constants";
import { DataRetentionService } from "@apps/backend/modules/data-retention/services/data-retention.service";
import { OrderStatus } from "@apps/backend/modules/order/constants/order.constants";
import { getTestPrisma } from "@apps/backend/test/integration/db";
import {
  createTestConsumer,
  createTestOrder,
  createTestProduct,
  createTestSeller,
  createTestStore,
} from "@apps/backend/test/integration/factories";
import { testUploadUrl as photo } from "@apps/backend/test/integration/upload-url";

type Prisma = ReturnType<typeof getTestPrisma>;

/** 바깥 연결은 흉내로 두고 DB만 진짜로. 지우라고 넘긴 사진 주소를 함께 돌려준다 */
function setup(prisma: Prisma) {
  const cleanup = { deleteAllForConsumer: vi.fn().mockResolvedValue({ photoUrls: [] }) };
  const upload = { deleteFilesByUrl: vi.fn().mockResolvedValue(0) };
  const withdraw = new AuthWithdrawService(
    ...([
      prisma,
      { revokeToken: vi.fn() },
      { unlink: vi.fn() },
      { revoke: vi.fn() },
      cleanup,
      cleanup,
      { deleteAllForSeller: vi.fn() },
      upload,
    ] as unknown as ConstructorParameters<typeof AuthWithdrawService>),
  );
  const retention = new DataRetentionService(
    prisma,
    upload as unknown as ConstructorParameters<typeof DataRetentionService>[1],
  );
  return { withdraw, retention, upload };
}

const yearsLater = (years: number, days = 0) => {
  const d = new Date();
  d.setUTCFullYear(d.getUTCFullYear() + years);
  d.setUTCDate(d.getUTCDate() + days);
  return d;
};

describe("탈퇴 뒤 보관과 파기 (integration)", () => {
  it("탈퇴한 손님의 지난 주문은 이름·번호·환불 계좌·사유를 나눠 보관하고 사장님 화면 칸에는 남기지 않는다", async () => {
    const prisma = getTestPrisma();
    const { withdraw, retention } = setup(prisma);
    const seller = await createTestSeller(prisma);
    const store = await createTestStore(prisma, seller.id);
    const product = await createTestProduct(prisma, store.id);
    const leaving = await createTestConsumer(prisma);
    const staying = await createTestConsumer(prisma);
    const contact = {
      reservationContactName: "김손님",
      reservationPhone: "01012345678",
      depositorName: "김입금",
      refundBankName: "KAKAO_BANK" as const,
      refundBankAccountNumber: "enc:v1:abc",
      refundAccountHolderName: "김손님",
      userCancelReason: "제 이름은 김손님이에요",
      orderStatus: OrderStatus.CANCEL_COMPLETED,
    };
    const mine = await createTestOrder(
      prisma,
      { consumerId: leaving.id, productId: product.id, storeId: store.id },
      { ...contact, pickupDate: new Date("2027-01-05T03:00:00Z") },
    );
    const pickedUp = await createTestOrder(
      prisma,
      { consumerId: leaving.id, productId: product.id, storeId: store.id },
      { reservationContactName: "김손님", orderStatus: OrderStatus.PICKUP_COMPLETED },
    );
    const other = await createTestOrder(
      prisma,
      { consumerId: staying.id, productId: product.id, storeId: store.id },
      contact,
    );
    await prisma.userNotification.create({
      data: {
        consumerId: leaving.id,
        appSurface: "USER_WEB",
        category: "ORDER",
        title: "픽업이 내일이에요",
        body: "딸기 케이크",
      },
    });

    await withdraw.withdraw(AUDIENCE.CONSUMER, leaving.id, "이제 안 써요");

    const shown = await prisma.order.findUniqueOrThrow({ where: { id: mine.id } });
    expect(shown).toMatchObject({
      reservationContactName: "탈퇴한 손님",
      reservationPhone: null,
      depositorName: null,
      refundBankName: null,
      refundBankAccountNumber: null,
      refundAccountHolderName: null,
      totalPrice: mine.totalPrice,
      orderStatus: OrderStatus.CANCEL_COMPLETED,
    });
    // 사유는 비우지 않고 글만 바꾼다 — 화면이 이 칸이 있는지로 "손님이 취소"를 안다
    expect(shown.userCancelReason).toBeTruthy();
    expect(shown.userCancelReason).not.toContain("김손님");
    const plain = await prisma.order.findUniqueOrThrow({ where: { id: pickedUp.id } });
    expect(plain.userCancelReason).toBeNull();
    expect(
      (await prisma.order.findUniqueOrThrow({ where: { id: other.id } })).reservationPhone,
    ).toBe("01012345678");

    const kept = await prisma.withdrawnOrderContact.findUniqueOrThrow({
      where: { orderId: mine.id },
    });
    expect(kept).toMatchObject({
      reservationContactName: "김손님",
      reservationPhone: "01012345678",
      depositorName: "김입금",
      refundBankAccountNumber: "enc:v1:abc",
      userCancelReason: "제 이름은 김손님이에요",
    });
    // 주문한 때보다 픽업이 늦으면 픽업부터 5년
    expect(kept.keepUntil.toISOString()).toBe("2032-01-05T03:00:00.000Z");
    expect(await prisma.userNotification.count({ where: { consumerId: leaving.id } })).toBe(0);

    // 5년이 지나면 지우고, 다음 날 다시 만들지 않는다
    expect((await retention.runOnce(yearsLater(4))).orderContacts).toBe(0);
    expect((await retention.runOnce(yearsLater(5, 30))).orderContacts).toBe(2);
    expect(await retention.runOnce(yearsLater(5, 31))).toMatchObject({
      withdrawnOrders: 0,
      orderContacts: 0,
    });
    expect(await prisma.withdrawnOrderContact.count()).toBe(0);
  });

  it("이 표가 생기기 전에 탈퇴한 손님의 주문도 매일 정리가 옮긴다", async () => {
    const prisma = getTestPrisma();
    const { retention } = setup(prisma);
    const store = await createTestStore(prisma, (await createTestSeller(prisma)).id);
    const product = await createTestProduct(prisma, store.id);
    const gone = await createTestConsumer(prisma, { withdrawnAt: new Date(), isActive: false });
    const order = await createTestOrder(
      prisma,
      { consumerId: gone.id, productId: product.id, storeId: store.id },
      { reservationContactName: "박손님", reservationPhone: "01099998888" },
    );
    expect((await retention.runOnce()).withdrawnOrders).toBe(1);
    expect((await retention.runOnce()).withdrawnOrders).toBe(0);
    expect(
      (await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).reservationPhone,
    ).toBeNull();
  });

  it("탈퇴한 사장님: 계좌·연락처는 바로, 주문이 없던 스토어는 상품·사진까지, 있던 스토어의 거래 기록은 5년 뒤에 비운다", async () => {
    const prisma = getTestPrisma();
    const { withdraw, retention, upload } = setup(prisma);
    const seller = await createTestSeller(prisma);
    const full = {
      logoImageUrl: photo("logo.jpg"),
      description: "동네 케이크 가게",
      phoneNumber: "0212345678",
      bankName: "KAKAO_BANK" as const,
      bankAccountNumber: "enc:v1:xyz",
      accountHolderName: "홍길동",
      kakaoChannelId: "_abc",
      instagramId: "picake",
      roadAddress: "서울 마포구 양화로 1",
      latitude: 37.55,
      longitude: 126.92,
      calendarFeedToken: "feed-token-1",
    };
    const sold = await createTestStore(prisma, seller.id, { ...full, name: "주문 있던 가게" });
    const unsold = await createTestStore(prisma, seller.id, {
      ...full,
      name: "주문 없던 가게",
      businessNo: "111-11-11111",
      logoImageUrl: photo("logo2.jpg"),
      calendarFeedToken: "feed-token-2",
    });
    const soldProduct = await createTestProduct(prisma, sold.id, { images: [photo("sold.jpg")] });
    await createTestProduct(prisma, unsold.id, {
      images: [photo("unsold.jpg")],
      detailDescription: `<p>설명</p><img src="${photo("detail.jpg")}">`,
    });
    const consumer = await createTestConsumer(prisma);
    const order = await createTestOrder(
      prisma,
      { consumerId: consumer.id, productId: soldProduct.id, storeId: sold.id },
      { orderStatus: OrderStatus.PICKUP_COMPLETED },
    );
    await prisma.storeFeed.create({
      data: { storeId: sold.id, title: "소식", content: "글", imageUrls: [photo("feed.jpg")] },
    });
    await prisma.storeLike.create({ data: { consumerId: consumer.id, storeId: unsold.id } });
    await prisma.shop.create({ data: { storeId: unsold.id, name: "주문 없던 가게" } });
    await prisma.userNotificationPreference.create({
      data: { sellerId: seller.id, storeId: sold.id, appSurface: "SELLER_WEB" },
    });

    await withdraw.withdraw(AUDIENCE.SELLER, seller.id, "폐업해요");

    const cleared = {
      logoImageUrl: null,
      description: null,
      phoneNumber: null,
      bankName: null,
      bankAccountNumber: null,
      accountHolderName: null,
      kakaoChannelId: null,
      instagramId: null,
      calendarFeedToken: null,
    };
    const soldAfter = await prisma.store.findUniqueOrThrow({ where: { id: sold.id } });
    expect(soldAfter).toMatchObject({
      ...cleared,
      name: "주문 있던 가게",
      businessNo: "000-00-00000",
      representativeName: "홍길동",
      roadAddress: "서울 마포구 양화로 1",
    });
    const unsoldAfter = await prisma.store.findUniqueOrThrow({ where: { id: unsold.id } });
    expect(unsoldAfter).toMatchObject({
      ...cleared,
      name: "탈퇴한 가게",
      businessNo: "WITHDRAWN",
      representativeName: "",
      roadAddress: null,
      latitude: null,
    });
    expect(await prisma.product.count({ where: { storeId: unsold.id } })).toBe(0);
    expect(await prisma.product.count({ where: { storeId: sold.id } })).toBe(1);
    expect(await prisma.storeFeed.count()).toBe(0);
    expect(await prisma.storeLike.count()).toBe(0);
    expect(await prisma.userNotificationPreference.count()).toBe(0);
    expect((await prisma.shop.findFirstOrThrow({ where: { storeId: unsold.id } })).name).toBe(
      "탈퇴한 가게",
    );
    const deleted = upload.deleteFilesByUrl.mock.calls.flatMap(([urls]) => urls as string[]);
    expect(deleted.sort()).toEqual(
      ["logo.jpg", "logo2.jpg", "feed.jpg", "unsold.jpg", "detail.jpg"].map(photo).sort(),
    );

    // 거래 기록은 마지막 거래부터 5년 뒤에 비운다. 손님의 지난 주문은 남는다
    expect((await retention.runOnce(yearsLater(4))).withdrawnStores).toBe(0);
    expect((await retention.runOnce(yearsLater(5, 2))).withdrawnStores).toBe(1);
    expect((await retention.runOnce(yearsLater(5, 3))).withdrawnStores).toBe(0);
    expect(await prisma.store.findUniqueOrThrow({ where: { id: sold.id } })).toMatchObject({
      name: "탈퇴한 가게",
      businessNo: "WITHDRAWN",
      roadAddress: null,
    });
    expect(
      (await prisma.product.findUniqueOrThrow({ where: { id: soldProduct.id } }))
        .productNoticeProducer,
    ).toBe("");
    expect(await prisma.order.count({ where: { id: order.id } })).toBe(1);
  });

  it("탈퇴한 가게에 물어본 견적: 답하지 않은 자리는 '어려워요'로 돌리고, 적어 보낸 연락할 곳은 지운다", async () => {
    const prisma = getTestPrisma();
    const { withdraw } = setup(prisma);
    const seller = await createTestSeller(prisma);
    const store = await createTestStore(prisma, seller.id);
    const consumer = await createTestConsumer(prisma);
    const ask = async (quoted: boolean) => {
      const request = await prisma.quoteRequest.create({
        data: {
          consumerId: consumer.id,
          pickupDate: "2027-02-10",
          pickupStartAt: yearsLater(0, 10),
          deadlineAt: yearsLater(0, 9),
          size: "NO1",
          quantity: 1,
          budgetMin: 30000,
          stores: { create: { storeId: store.id, name: store.name, phone: "0212345678" } },
        },
        include: { stores: true },
      });
      const targetId = request.stores[0].id;
      if (quoted) {
        await prisma.quote.create({
          data: {
            quoteRequestId: request.id,
            targetId,
            source: "SELLER",
            unitPrice: 45000,
            similarity: "SIMILAR",
            contacts: [{ type: "PHONE", value: "0212345678" }],
          },
        });
      }
      return targetId;
    };
    const waiting = await ask(false);
    const answered = await ask(true);

    await withdraw.withdraw(AUDIENCE.SELLER, seller.id, "폐업해요");

    const targets = await prisma.quoteRequestStore.findMany({ include: { quote: true } });
    const byId = new Map(targets.map((t) => [t.id, t]));
    expect(byId.get(waiting)).toMatchObject({ phone: null, storeId: store.id });
    expect(byId.get(waiting)?.declinedAt).toBeInstanceOf(Date);
    expect(byId.get(answered)?.declinedAt).toBeNull();
    expect(byId.get(answered)?.quote?.contacts).toEqual([]);
  });

  it("위치 이용 기록은 6개월, 가게 대신 입력 기록과 관리자 접속 기록은 1년(권한을 주고 거둔 줄은 3년) 뒤에 지운다", async () => {
    const prisma = getTestPrisma();
    const { retention } = setup(prisma);
    const now = new Date("2027-12-31T03:00:00Z");
    const consumer = await createTestConsumer(prisma);
    await prisma.locationUsageLog.createMany({
      data: ["2027-06-29T00:00:00Z", "2027-07-02T00:00:00Z"].map((usedAt) => ({
        consumerId: consumer.id,
        purpose: "MAP" as const,
        usedAt: new Date(usedAt),
      })),
    });
    for (const startedAt of ["2026-12-30T00:00:00Z", "2027-01-01T00:00:00Z"]) {
      await prisma.adminActAsSession.create({
        data: {
          adminId: "admin-1",
          adminUsername: "operator",
          sellerId: "seller-1",
          storeId: "store-1",
          reason: "첫 상품 올리기",
          startedAt: new Date(startedAt),
          expiresAt: new Date(startedAt),
        },
      });
    }
    const accessLog = (createdAt: string, method: string, route: string) => ({
      adminId: "admin-1",
      adminUsername: "operator",
      method,
      route,
      status: 200,
      createdAt: new Date(createdAt),
    });
    const keep = [
      accessLog("2027-01-01T00:00:00Z", "GET", "/admin/member-management/consumers"),
      // 관리자 권한을 주고 거둔 줄은 3년
      accessLog("2025-01-02T00:00:00Z", "PATCH", "/admin/admin-management/requests/:id"),
      accessLog("2025-01-02T00:00:01Z", "DELETE", "/admin/api-keys/:id"),
      accessLog("2025-01-02T00:00:02Z", "POST", "/admin/mypage/withdraw"),
    ];
    await prisma.adminAccessLog.createMany({
      data: [
        ...keep,
        accessLog("2026-12-30T00:00:00Z", "GET", "/admin/member-management/consumers"),
        // 권한 화면을 보기만 한 줄은 1년, 권한을 준 줄도 3년이 지나면 지운다
        accessLog("2026-12-30T00:00:00Z", "GET", "/admin/admin-management/accounts"),
        accessLog("2024-12-30T00:00:00Z", "POST", "/admin/api-keys"),
      ],
    });
    expect(await retention.runOnce(now)).toMatchObject({
      locationLogs: 1,
      actAsLogs: 1,
      adminAccessLogs: 3,
    });
    expect(
      (await prisma.adminAccessLog.findMany()).map((l) => l.createdAt.getTime()).sort(),
    ).toEqual(keep.map((l) => l.createdAt.getTime()).sort());
    expect((await prisma.locationUsageLog.findMany()).map((l) => l.usedAt.toISOString())).toEqual([
      "2027-07-02T00:00:00.000Z",
    ]);
  });

  it("연결해 둔 AI와 AI가 한 일의 기록은 탈퇴하면 바로 지운다", async () => {
    const prisma = getTestPrisma();
    const { withdraw } = setup(prisma);
    const consumer = await createTestConsumer(prisma);
    const seller = await createTestSeller(prisma);
    const connection = (owner: { consumerId: string } | { sellerId: string }) => ({
      ...owner,
      app: "claude",
      clientId: "c",
      redirectUri: "r",
      codeChallenge: "x",
    });
    for (const owner of [{ consumerId: consumer.id }, { sellerId: seller.id }]) {
      await prisma.aiConnection.create({
        data: {
          ...connection(owner),
          calls: { create: { tool: "get_shop", isSuccess: true } },
        },
      });
    }
    await withdraw.withdraw(AUDIENCE.CONSUMER, consumer.id, "x");
    expect(await prisma.aiConnection.count()).toBe(1);
    await withdraw.withdraw(AUDIENCE.SELLER, seller.id, "x");
    expect(await prisma.aiConnection.count()).toBe(0);
    expect(await prisma.aiToolCall.count()).toBe(0);
  });
});
