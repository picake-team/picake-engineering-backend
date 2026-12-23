import { afterEach, describe, expect, it, vi } from "vitest";

import { PrismaService } from "@apps/backend/infra/database/prisma.service";
import { SentryUtil } from "@apps/backend/common/utils/sentry.util";

/** /health가 보는 DB 연결 확인. 진짜 DB 없이 질의 결과만 바꿔 본다 */
describe("PrismaService.checkConnection", () => {
  afterEach(() => vi.restoreAllMocks());

  it("한 번 끊겼다 돌아오면 다시 연결됨으로 답한다(전에는 다시 켤 때까지 /health가 503, 12-23 검토)", async () => {
    vi.spyOn(SentryUtil, "captureExceptionThrottled").mockReturnValue(true);
    const query = vi
      .fn()
      .mockResolvedValueOnce([1])
      .mockRejectedValueOnce(new Error("connection refused"))
      .mockResolvedValue([1]);
    const service = Object.assign(Object.create(PrismaService.prototype), {
      isConnected: true,
      $queryRaw: query,
    }) as PrismaService;

    expect(await service.checkConnection()).toBe(true);
    expect(await service.checkConnection()).toBe(false);
    expect(service.getConnectionStatus()).toBe(false);
    expect(await service.checkConnection()).toBe(true);
    expect(service.getConnectionStatus()).toBe(true);
    expect(query).toHaveBeenCalledTimes(3);
  });
});
