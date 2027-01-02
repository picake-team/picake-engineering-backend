import type { ConfigService } from "@nestjs/config";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DesignPhotoService } from "@apps/backend/modules/ai-connect/mcp/consumer/design-photo.service";
import type { UploadService } from "@apps/backend/modules/upload/upload.service";

describe("DesignPhotoService", () => {
  const fetchMock = vi.fn();
  const uploadFile = vi.fn().mockResolvedValue("https://cdn.test/uploads/a.jpg");
  const service = new DesignPhotoService(
    { get: () => "https://picakes.test" } as unknown as ConfigService,
    { uploadFile } as unknown as UploadService,
  );

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("우리 사이트의 디자인 사진을 저장소로 옮긴다", async () => {
    fetchMock.mockResolvedValue(new Response("x", { headers: { "Content-Type": "image/jpeg" } }));
    expect(await service.copy("bento-heart-lettering.jpg")).toBe("https://cdn.test/uploads/a.jpg");
    expect(fetchMock.mock.calls[0][0]).toBe(
      "https://picakes.test/images/designs/bento-heart-lettering.jpg",
    );
    expect(uploadFile.mock.calls[0][0]).toMatchObject({
      originalname: "bento-heart-lettering.jpg",
      mimetype: "image/jpeg",
    });
  });

  it("다른 주소로 새거나 사진이 아니면 받지 않는다", async () => {
    for (const file of ["../../secret.jpg", "a.jpg?x=1", "https://evil.test/a.jpg", "a.svg", ""]) {
      await expect(service.copy(file), file).rejects.toThrow("찾지 못했어요");
    }
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockResolvedValue(
      new Response("<html>", { headers: { "Content-Type": "text/html" } }),
    );
    await expect(service.copy("a.jpg")).rejects.toThrow("가져오지 못했어요");
    fetchMock.mockRejectedValue(new Error("timeout"));
    await expect(service.copy("a.jpg")).rejects.toThrow("가져오지 못했어요");
    expect(uploadFile).not.toHaveBeenCalled();
  });
});
