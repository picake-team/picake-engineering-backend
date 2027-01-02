import { randomUUID } from "node:crypto";
import { NotFoundException } from "@nestjs/common";
import type { ConfigService } from "@nestjs/config";
import { describe, expect, it } from "vitest";

import type { Prisma } from "@apps/backend/infra/database/prisma/generated/client";
import { StoreVisitService } from "@apps/backend/modules/store/services/store-visit.service";
import { storeVisitorKey } from "@apps/backend/modules/store/utils/store-visit.util";
import { closeStoresOfWithdrawnSeller } from "@apps/backend/modules/data-retention/utils/withdrawn-store.util";
import { getTestPrisma } from "@apps/backend/test/integration/db";
import {
  createTestConsumer,
  createTestProduct,
  createTestSeller,
  createTestStore,
} from "@apps/backend/test/integration/factories";

/**
 * 스토어 방문 기록(기획 I-119): 손님이 한 일만, 같은 기기가 30분 안에 다시 한 것은 한 번으로 남긴다.
 */
describe("StoreVisitService (integration)", () => {
  const DAY = 24 * 60 * 60 * 1000;
  const at = (time: string) => new Date(`2027-01-05T${time}+09:00`);

  async function setup(seller: Partial<Prisma.SellerUncheckedCreateInput> = {}, team = "") {
    const prisma = getTestPrisma();
    const owner = await createTestSeller(prisma, seller);
    const store = await createTestStore(prisma, owner.id);
    const product = await createTestProduct(prisma, store.id);
    const service = new StoreVisitService(prisma, { get: () => team } as unknown as ConfigService);
    const rows = () =>
      prisma.storeVisit.findMany({ where: { storeId: store.id }, orderBy: { createdAt: "asc" } });
    return { prisma, owner, store, product, service, rows };
  }

  it("같은 기기가 30분 안에 다시 본 것은 한 번, 다음 칸이면 또 센다. 기기 값은 바꿔 저장한다", async () => {
    const { store, product, service, rows } = await setup();
    const visitorKey = randomUUID();
    const view = { visitorKey, kind: "PRODUCT_VIEW", productId: product.id } as const;
    await service.recordVisit(store.id, { ...view, source: "HOME" }, {}, at("10:00:00"));
    await service.recordVisit(store.id, view, {}, at("10:20:00"));
    await service.recordVisit(store.id, view, {}, at("10:31:00"));
    await service.recordVisit(store.id, { visitorKey, kind: "STORE_VIEW" }, {}, at("10:20:00"));

    const saved = await rows();
    expect(saved.map((row) => [row.kind, row.productId, row.source])).toEqual([
      ["PRODUCT_VIEW", product.id, "HOME"],
      ["STORE_VIEW", "", null],
      ["PRODUCT_VIEW", product.id, null],
    ]);
    expect(new Set(saved.map((row) => row.visitorKey))).toEqual(
      new Set([storeVisitorKey(store.id, visitorKey)]),
    );
  });

  it("다른 길로 본 지 30분 안에 사장님 링크로 또 오면 링크로 온 것으로 고치고, 거꾸로는 고치지 않는다", async () => {
    const { store, product, service, rows } = await setup();
    const view = { visitorKey: randomUUID(), kind: "STORE_VIEW" } as const;
    await service.recordVisit(store.id, { ...view, source: "HOME" }, {}, at("10:00:00"));
    await service.recordVisit(
      store.id,
      { ...view, kind: "PRODUCT_VIEW", productId: product.id, source: "HOME" },
      {},
      at("10:01:00"),
    );
    await service.recordVisit(store.id, { ...view, source: "LINK" }, {}, at("10:10:00"));
    await service.recordVisit(store.id, { ...view, source: "SEARCH" }, {}, at("10:20:00"));
    expect((await rows()).map((row) => [row.kind, row.source])).toEqual([
      ["STORE_VIEW", "LINK"],
      ["PRODUCT_VIEW", "HOME"],
    ]);
  });

  it("같은 요청이 한꺼번에 와도 한 줄이다", async () => {
    const { store, service, rows } = await setup();
    const dto = { visitorKey: randomUUID(), kind: "STORE_VIEW" } as const;
    await Promise.all(
      Array.from({ length: 5 }, () => service.recordVisit(store.id, dto, {}, at("10:00:00"))),
    );
    expect(await rows()).toHaveLength(1);
  });

  it("손님이 열 수 없는 스토어(예시·탈퇴·없는 스토어)와 다른 스토어 상품은 404이고 남기지 않는다", async () => {
    const { prisma, store, service } = await setup();
    const demo = await createTestStore(prisma, (await createTestSeller(prisma)).id, {
      businessNo: "DEMO-STORE",
    });
    const goneSeller = await createTestSeller(prisma, { withdrawnAt: new Date() });
    const gone = await createTestStore(prisma, goneSeller.id);
    const other = await createTestProduct(prisma, demo.id);

    const dto = { visitorKey: randomUUID(), kind: "STORE_VIEW" } as const;
    for (const id of [demo.id, gone.id, "no-such-store"]) {
      await expect(service.recordVisit(id, dto)).rejects.toBeInstanceOf(NotFoundException);
    }
    await expect(
      service.recordVisit(store.id, { ...dto, kind: "PRODUCT_VIEW", productId: other.id }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(await prisma.storeVisit.count()).toBe(0);
  });

  it("검색 로봇은 세지 않는다", async () => {
    const { store, service, rows } = await setup();
    await service.recordVisit(
      store.id,
      { visitorKey: randomUUID(), kind: "STORE_VIEW" },
      { userAgent: "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)" },
    );
    expect(await rows()).toHaveLength(0);
  });

  it("사장님이 손님 화면에 로그인하면 그 기기로 센 것을 지우고 그 뒤로도 세지 않는다. 다른 기기는 그대로다", async () => {
    const { prisma, store, service, rows } = await setup({ kakaoId: "kakao-owner" });
    const me = await createTestConsumer(prisma, { kakaoId: "kakao-owner" });
    const customer = await createTestConsumer(prisma);
    const mine = randomUUID();
    const theirs = randomUUID();
    const view = (visitorKey: string) => ({ visitorKey, kind: "STORE_VIEW" }) as const;

    await service.recordVisit(store.id, view(mine), {}, at("10:00:00")); // 로그인 전
    await service.recordVisit(store.id, view(theirs), { consumerId: customer.id }, at("10:00:00"));
    expect(await rows()).toHaveLength(2);

    await service.recordVisit(store.id, view(mine), { consumerId: me.id }, at("10:05:00"));
    await service.recordVisit(store.id, view(mine), {}, at("12:00:00")); // 로그아웃하고 다시

    const saved = await rows();
    expect(saved.map((row) => [row.visitorKey, row.kind])).toEqual([
      [storeVisitorKey(store.id, theirs), "STORE_VIEW"],
      [storeVisitorKey(store.id, mine), "OWN_DEVICE"],
    ]);
  });

  it("사장님 화면을 쓰는 브라우저(ownDevice)도 세지 않고, 표시는 그 스토어에만 붙는다", async () => {
    const { prisma, store, service } = await setup();
    const otherStore = await createTestStore(prisma, (await createTestSeller(prisma)).id);
    const visitorKey = randomUUID();
    await service.recordVisit(store.id, { visitorKey, kind: "STORE_VIEW", ownDevice: true });
    await service.recordVisit(store.id, { visitorKey, kind: "STORE_VIEW" });
    await service.recordVisit(otherStore.id, { visitorKey, kind: "STORE_VIEW" });

    const saved = await prisma.storeVisit.findMany({ orderBy: { createdAt: "asc" } });
    expect(saved.map((row) => [row.storeId, row.kind])).toEqual([
      [store.id, "OWN_DEVICE"],
      [otherStore.id, "STORE_VIEW"],
    ]);
  });

  it("운영자로 적어 둔 손님 계정은 어느 스토어에서도 세지 않는다", async () => {
    const prisma = getTestPrisma();
    const operator = await createTestConsumer(prisma);
    const { store, service, rows } = await setup({}, ` someone-else, ${operator.id} `);
    const dto = { visitorKey: randomUUID(), kind: "STORE_VIEW" } as const;
    await service.recordVisit(store.id, dto, { consumerId: operator.id });
    expect((await rows()).map((row) => row.kind)).toEqual(["OWN_DEVICE"]);
  });

  it("190일 지난 기록은 지운다", async () => {
    const { store, service, rows } = await setup();
    const now = new Date();
    const view = () => ({ visitorKey: randomUUID(), kind: "STORE_VIEW" }) as const;
    await service.recordVisit(store.id, view(), {}, new Date(now.getTime() - 191 * DAY));
    await service.recordVisit(store.id, view(), {}, new Date(now.getTime() - 189 * DAY));
    expect(await service.deleteExpiredVisits(now)).toBe(1);
    expect(await rows()).toHaveLength(1);
  });

  it("사장님이 탈퇴하면 그 스토어의 방문 기록을 지운다", async () => {
    const { prisma, owner, store, service, rows } = await setup();
    await service.recordVisit(store.id, { visitorKey: randomUUID(), kind: "STORE_VIEW" });
    await prisma.$transaction((tx) => closeStoresOfWithdrawnSeller(tx, owner.id, new Date()));
    expect(await rows()).toHaveLength(0);
  });
});
