import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@apps/backend/modules/search-notify/utils/indexnow.util", () => ({
  submitIndexNow: vi.fn(),
}));
vi.mock("@apps/backend/common/utils/sentry.util", () => ({
  SentryUtil: { captureException: vi.fn() },
}));

import type { ConfigService } from "@nestjs/config";
import { SentryUtil } from "@apps/backend/common/utils/sentry.util";
import { EnableStatus } from "@apps/backend/modules/product/constants/product.constants";
import { SearchNotifyService } from "@apps/backend/modules/search-notify/search-notify.service";
import { submitIndexNow } from "@apps/backend/modules/search-notify/utils/indexnow.util";
import {
  DEMO_STORE_BUSINESS_NO,
  REVIEW_STORE_BUSINESS_NO,
  TEST_STORE_IDS,
} from "@apps/backend/modules/store/constants/store.constants";
import { getTestPrisma } from "@apps/backend/test/integration/db";
import {
  createTestProduct,
  createTestSeller,
  createTestStore,
} from "@apps/backend/test/integration/factories";

const LONG_AGO = new Date("2026-01-01T00:00:00.000Z");

describe("SearchNotifyService — 새 가게·상품 주소를 네이버에 알리기 (integration)", () => {
  const submit = vi.mocked(submitIndexNow);

  beforeEach(() => {
    submit.mockReset().mockResolvedValue(200);
    vi.mocked(SentryUtil.captureException).mockReset();
  });

  const createService = (key: string | undefined = "test-key") =>
    new SearchNotifyService(getTestPrisma(), {
      get: (name: string) => (name === "INDEXNOW_KEY" ? key : "https://picakes.test"),
    } as unknown as ConfigService);

  /** 전부터 있던 가게와 상품 하나, 그리고 그 상태를 기준으로 잡은 서버 */
  async function setup() {
    const prisma = getTestPrisma();
    const seller = await createTestSeller(prisma);
    const store = await createTestStore(prisma, seller.id, { createdAt: LONG_AGO });
    const product = await createTestProduct(prisma, store.id, { createdAt: LONG_AGO });
    const service = createService();
    await service.runOnce();
    expect(submit).not.toHaveBeenCalled();
    return { prisma, seller, service, store, product };
  }

  /** 한 번 돌고 그때 알린 주소(정렬) */
  async function run(service: SearchNotifyService): Promise<string[]> {
    submit.mockClear();
    await service.runOnce();
    return submit.mock.calls.flatMap(([{ paths }]) => paths).sort();
  }

  it("새 상품이 보이면 상품과 그 가게 주소를 한 번만 알린다", async () => {
    const { prisma, service, store } = await setup();
    const added = await createTestProduct(prisma, store.id);
    expect(await run(service)).toEqual([`/product/${added.id}`, `/store/${store.id}`]);
    expect(submit).toHaveBeenCalledWith({
      origin: "https://picakes.test",
      key: "test-key",
      paths: expect.any(Array),
    });
    expect(await run(service)).toEqual([]);
  });

  it("내용이 바뀐 상품만 알리고, 하트처럼 화면 내용이 아닌 것은 알리지 않는다", async () => {
    const { prisma, service, product } = await setup();
    await prisma.product.update({ where: { id: product.id }, data: { likeCount: 3 } });
    expect(await run(service)).toEqual([]);
    await prisma.product.update({ where: { id: product.id }, data: { salePrice: 41000 } });
    expect(await run(service)).toEqual([`/product/${product.id}`]);
  });

  it("가게 이름이 바뀌면 그 가게의 상품 화면도 알린다(상품 화면 제목에 가게 이름이 들어감)", async () => {
    const { prisma, service, store, product } = await setup();
    await prisma.store.update({ where: { id: store.id }, data: { name: "새 이름" } });
    expect(await run(service)).toEqual([`/product/${product.id}`, `/store/${store.id}`]);
  });

  it("숨기거나 탈퇴로 내려간 주소도 알린다", async () => {
    const { prisma, seller, service, store, product } = await setup();
    await prisma.product.update({
      where: { id: product.id },
      data: { visibilityStatus: EnableStatus.DISABLE },
    });
    expect(await run(service)).toEqual([`/product/${product.id}`, `/store/${store.id}`]);
    await prisma.seller.update({ where: { id: seller.id }, data: { isActive: false } });
    expect(await run(service)).toEqual([`/store/${store.id}`]);
  });

  it("예시·심사용·확인용 가게는 알리지 않는다", async () => {
    const { prisma, service } = await setup();
    for (const store of [
      { businessNo: DEMO_STORE_BUSINESS_NO },
      { businessNo: REVIEW_STORE_BUSINESS_NO },
      { id: TEST_STORE_IDS[0] },
    ]) {
      const seller = await createTestSeller(prisma);
      const { id } = await createTestStore(prisma, seller.id, store);
      await createTestProduct(prisma, id);
    }
    expect(await run(service)).toEqual([]);
  });

  it("서버가 막 켜졌으면 한 시간 안에 생긴 것만 알린다", async () => {
    const { prisma, store } = await setup();
    const added = await createTestProduct(prisma, store.id);
    expect(await run(createService())).toEqual([`/product/${added.id}`]);
  });

  it("실패하면 다음 번에 다시 알리고, 세 번 이어지면 Sentry로 한 번만 남긴다", async () => {
    const { prisma, service, product } = await setup();
    await prisma.product.update({ where: { id: product.id }, data: { name: "새 이름" } });
    submit.mockRejectedValue(new Error("indexnow HTTP 500"));
    for (let i = 0; i < 4; i++) expect(await run(service)).toEqual([`/product/${product.id}`]);
    expect(SentryUtil.captureException).toHaveBeenCalledTimes(1);
    submit.mockResolvedValue(202);
    expect(await run(service)).toEqual([`/product/${product.id}`]);
    expect(await run(service)).toEqual([]);
  });

  it("열쇠가 없으면(로컬·staging) 아무것도 하지 않는다", async () => {
    await setup();
    const prisma = getTestPrisma();
    const service = createService("");
    const findMany = vi.spyOn(prisma.store, "findMany");
    service.onModuleInit();
    await service.runOnce();
    expect(findMany).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
    findMany.mockRestore();
  });
});
