import { afterEach, describe, expect, it, vi } from "vitest";
import { submitIndexNow } from "@apps/backend/modules/search-notify/utils/indexnow.util";

const submission = {
  origin: "https://picakes.test",
  key: "test-key",
  paths: ["/store/s1", "/product/p1"],
};

const respond = (status: number) => {
  const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
};

describe("submitIndexNow — 네이버에 주소 알리기", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("사이트·열쇠·전체 주소를 본문에 담아 보낸다(열쇠를 주소에 붙이지 않는다)", async () => {
    const fetchMock = respond(200);
    await expect(submitIndexNow(submission)).resolves.toBe(200);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://searchadvisor.naver.com/indexnow");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body)).toEqual({
      host: "picakes.test",
      key: "test-key",
      urlList: ["https://picakes.test/store/s1", "https://picakes.test/product/p1"],
    });
  });

  it("202(받았고 열쇠 확인 중)도 성공이다", async () => {
    respond(202);
    await expect(submitIndexNow(submission)).resolves.toBe(202);
  });

  it.each([400, 403, 422, 429, 500])(
    "%i이면 실패로 알리고 열쇠는 글에 담지 않는다",
    async (status) => {
      respond(status);
      await expect(submitIndexNow(submission)).rejects.toThrow(`indexnow HTTP ${status}`);
      await expect(submitIndexNow(submission)).rejects.not.toThrow("test-key");
    },
  );
});
