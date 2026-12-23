import { describe, expect, it, vi } from "vitest";

import { AuthWithdrawService } from "@apps/backend/modules/auth/services/auth-withdraw.service";
import { AUDIENCE } from "@apps/backend/modules/auth/constants/auth.constants";
import { getTestPrisma } from "@apps/backend/test/integration/db";
import {
  createTestConsumer,
  createTestProduct,
  createTestSeller,
  createTestStore,
} from "@apps/backend/test/integration/factories";

describe("손님 탈퇴: 하트·최근 본 상품 (integration)", () => {
  it("탈퇴한 손님 것만 지우고 하트 수도 그만큼 줄인다", async () => {
    const prisma = getTestPrisma();
    const seller = await createTestSeller(prisma);
    const store = await createTestStore(prisma, seller.id);
    const product = await createTestProduct(prisma, store.id);
    const leaving = await createTestConsumer(prisma);
    const staying = await createTestConsumer(prisma);
    for (const consumer of [leaving, staying]) {
      await prisma.productLike.create({ data: { consumerId: consumer.id, productId: product.id } });
      await prisma.storeLike.create({ data: { consumerId: consumer.id, storeId: store.id } });
      await prisma.productRecentView.create({
        data: { consumerId: consumer.id, productId: product.id },
      });
    }
    await prisma.product.update({ where: { id: product.id }, data: { likeCount: 2 } });
    await prisma.store.update({ where: { id: store.id }, data: { likeCount: 2 } });

    const cleanup = { deleteAllForConsumer: vi.fn().mockResolvedValue({ photoUrls: [] }) };
    const service = new AuthWithdrawService(
      ...([
        prisma,
        { revokeToken: vi.fn() },
        { unlink: vi.fn() },
        { revoke: vi.fn() },
        cleanup,
        cleanup,
        { deleteAllForSeller: vi.fn() },
        { deleteFilesByUrl: vi.fn() },
      ] as unknown as ConstructorParameters<typeof AuthWithdrawService>),
    );
    await service.withdraw(AUDIENCE.CONSUMER, leaving.id, "이제 안 써요");

    const mine = { where: { consumerId: leaving.id } };
    const others = { where: { consumerId: staying.id } };
    for (const table of [prisma.productLike, prisma.storeLike, prisma.productRecentView]) {
      expect(await (table as typeof prisma.productLike).count(mine)).toBe(0);
      expect(await (table as typeof prisma.productLike).count(others)).toBe(1);
    }
    expect((await prisma.product.findUniqueOrThrow({ where: { id: product.id } })).likeCount).toBe(
      1,
    );
    expect((await prisma.store.findUniqueOrThrow({ where: { id: store.id } })).likeCount).toBe(1);
  });
});
