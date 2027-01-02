import { ForbiddenException, NotFoundException } from "@nestjs/common";
import { describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";

import type { JwtVerifiedPayload } from "@apps/backend/modules/auth/types/auth.types";
import { OrderEntrySource } from "@apps/backend/infra/database/prisma/generated/client";
import { StoreLinkStatsService } from "@apps/backend/modules/store/services/store-link-stats.service";
import { getTestPrisma } from "@apps/backend/test/integration/db";
import {
  createTestConsumer,
  createTestOrder,
  createTestProduct,
  createTestSeller,
  createTestStore,
} from "@apps/backend/test/integration/factories";

/**
 * 링크 효과(기획 I-45): 링크로 들어온 기기 수와 그 링크로 들어온 예약 수를 최근 30일로 센다.
 */
describe("링크 효과 (integration)", () => {
  const DAY = 24 * 60 * 60 * 1000;

  async function setup() {
    const prisma = getTestPrisma();
    const seller = await createTestSeller(prisma);
    const store = await createTestStore(prisma, seller.id);
    const user = { sub: seller.id } as JwtVerifiedPayload;
    return { prisma, store, user, service: new StoreLinkStatsService(prisma) };
  }

  it("예시 스토어·탈퇴한 사장님 가게에는 방문을 남기지 않는다(손님이 열 수 없는 가게, 12-23)", async () => {
    const { prisma, service } = await setup();
    const demoSeller = await createTestSeller(prisma);
    const demo = await createTestStore(prisma, demoSeller.id, { businessNo: "DEMO-STORE" });
    const goneSeller = await createTestSeller(prisma, { withdrawnAt: new Date() });
    const gone = await createTestStore(prisma, goneSeller.id);

    await expect(service.recordVisit(demo.id, randomUUID())).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(service.recordVisit(gone.id, randomUUID())).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(
      await prisma.storeLinkVisit.count({ where: { storeId: { in: [demo.id, gone.id] } } }),
    ).toBe(0);
  });

  it("같은 기기가 여러 번 열면 한 명으로 센다", async () => {
    const { prisma, store, user, service } = await setup();
    const a = randomUUID();
    await service.recordVisit(store.id, a);
    await service.recordVisit(store.id, a);
    await service.recordVisit(store.id, randomUUID());

    expect(await prisma.storeLinkVisit.count({ where: { storeId: store.id } })).toBe(2);
    const stats = await service.getStatsForSeller(store.id, user);
    expect(stats).toEqual({ days: 30, visitorCount: 2, reservationCount: 0 });
  });

  it("30일이 지난 방문과 예약은 세지 않고, 링크로 오지 않은 예약도 세지 않는다", async () => {
    const { prisma, store, user, service } = await setup();
    const now = new Date();
    const old = new Date(now.getTime() - 31 * DAY);
    await prisma.storeLinkVisit.create({
      data: {
        storeId: store.id,
        visitorKey: randomUUID(),
        firstVisitedAt: old,
        lastVisitedAt: old,
      },
    });
    await service.recordVisit(store.id, randomUUID());

    const consumer = await createTestConsumer(prisma);
    const product = await createTestProduct(prisma, store.id);
    const refs = { consumerId: consumer.id, productId: product.id, storeId: store.id };
    await createTestOrder(prisma, refs, { entrySource: OrderEntrySource.STORE_LINK });
    await createTestOrder(prisma, refs, {
      entrySource: OrderEntrySource.STORE_LINK,
      createdAt: old,
    });
    await createTestOrder(prisma, refs);
    // AI가 채워 준 주소로 온 예약(I-110)은 사장님 링크로 세지 않는다
    await createTestOrder(prisma, refs, { entrySource: OrderEntrySource.AI });

    const stats = await service.getStatsForSeller(store.id, user, now);
    expect(stats).toEqual({ days: 30, visitorCount: 1, reservationCount: 1 });
  });

  it("다른 판매자의 가게 숫자는 볼 수 없다", async () => {
    const { store, service } = await setup();
    const { user: other } = await setup();
    await expect(service.getStatsForSeller(store.id, other)).rejects.toThrow(ForbiddenException);
  });

  it("30일 지난 방문 기록은 지우고, 최근 것과 예약 표시는 남긴다", async () => {
    const { prisma, store, service } = await setup();
    const now = new Date();
    const old = new Date(now.getTime() - 31 * DAY);
    await prisma.storeLinkVisit.create({
      data: {
        storeId: store.id,
        visitorKey: randomUUID(),
        firstVisitedAt: old,
        lastVisitedAt: old,
      },
    });
    await service.recordVisit(store.id, randomUUID());
    const consumer = await createTestConsumer(prisma);
    const product = await createTestProduct(prisma, store.id);
    await createTestOrder(
      prisma,
      { consumerId: consumer.id, productId: product.id, storeId: store.id },
      { entrySource: OrderEntrySource.STORE_LINK, createdAt: old },
    );

    expect(await service.deleteExpiredVisits(now)).toBe(1);
    expect(await prisma.storeLinkVisit.count({ where: { storeId: store.id } })).toBe(1);
    expect(
      await prisma.order.count({
        where: { storeId: store.id, entrySource: OrderEntrySource.STORE_LINK },
      }),
    ).toBe(1);
  });

  it("없는 가게로는 방문을 남기지 않는다", async () => {
    const { service } = await setup();
    await expect(service.recordVisit("no-such-store", randomUUID())).rejects.toThrow(
      NotFoundException,
    );
  });
});
