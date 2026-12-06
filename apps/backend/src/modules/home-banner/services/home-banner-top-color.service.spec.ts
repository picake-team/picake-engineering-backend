import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@apps/backend/modules/home-banner/utils/banner-top-color.util", () => ({
  fetchBannerTopColor: vi.fn(),
}));
vi.mock("@apps/backend/common/utils/sentry.util", () => ({
  SentryUtil: { captureException: vi.fn() },
}));

import type { PrismaService } from "@apps/backend/infra/database/prisma.service";
import { HomeBannerTopColorService } from "@apps/backend/modules/home-banner/services/home-banner-top-color.service";
import { fetchBannerTopColor } from "@apps/backend/modules/home-banner/utils/banner-top-color.util";

const URL_A = "https://static-production.picakes.com/uploads/a.jpg";
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("HomeBannerTopColorService — 배너 맨 위 색 채우기", () => {
  const updateMany = vi.fn();
  let service: HomeBannerTopColorService;

  beforeEach(() => {
    updateMany.mockReset().mockResolvedValue({ count: 1 });
    vi.mocked(fetchBannerTopColor).mockReset();
    service = new HomeBannerTopColorService({
      homeBanner: { updateMany },
    } as unknown as PrismaService);
  });
  afterEach(() => vi.useRealTimers());

  it("만들 때: 계산한 색, 실패하면 null(배너 저장은 막지 않음)", async () => {
    vi.mocked(fetchBannerTopColor).mockResolvedValueOnce("#231B18");
    await expect(service.forImageUrl(URL_A)).resolves.toBe("#231B18");
    vi.mocked(fetchBannerTopColor).mockRejectedValueOnce(new Error("timeout"));
    await expect(service.forImageUrl(URL_A)).resolves.toBeNull();
  });

  it("색이 빈 배너만 뒤에서 채우고, 그 사이 그림이 바뀐 배너에는 넣지 않는다", async () => {
    vi.mocked(fetchBannerTopColor).mockResolvedValue("#EEEAE6");
    service.fillMissingInBackground([
      { id: "a", imageUrl: URL_A, topColor: null },
      { id: "b", imageUrl: URL_A, topColor: "#231B18" },
    ]);
    await flush();
    expect(fetchBannerTopColor).toHaveBeenCalledTimes(1);
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: "a", imageUrl: URL_A, topColor: null },
      data: { topColor: "#EEEAE6" },
    });
  });

  it("같은 배너를 동시에 두 번 받지 않는다", async () => {
    let resolve!: (v: string) => void;
    vi.mocked(fetchBannerTopColor).mockReturnValue(new Promise((r) => (resolve = r)));
    const row = { id: "a", imageUrl: URL_A, topColor: null };
    service.fillMissingInBackground([row]);
    service.fillMissingInBackground([row]);
    expect(fetchBannerTopColor).toHaveBeenCalledTimes(1);
    resolve("#F2F3F8");
    await flush();
  });

  it("실패한 배너는 10분 뒤에 다시 해 본다(목록을 부를 때마다 그림을 받지 않음)", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.mocked(fetchBannerTopColor).mockRejectedValue(new Error("403"));
    const row = { id: "a", imageUrl: URL_A, topColor: null };
    service.fillMissingInBackground([row]);
    await flush();
    service.fillMissingInBackground([row]);
    await flush();
    expect(fetchBannerTopColor).toHaveBeenCalledTimes(1);
    vi.setSystemTime(Date.now() + 10 * 60 * 1000 + 1);
    service.fillMissingInBackground([row]);
    await flush();
    expect(fetchBannerTopColor).toHaveBeenCalledTimes(2);
    expect(updateMany).not.toHaveBeenCalled();
  });
});
