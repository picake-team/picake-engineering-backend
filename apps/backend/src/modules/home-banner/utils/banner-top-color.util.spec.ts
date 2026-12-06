import sharp from "sharp";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  computeBannerTopColor,
  fetchBannerTopColor,
  HEX_COLOR_PATTERN,
  isFetchableBannerImageUrl,
} from "@apps/backend/modules/home-banner/utils/banner-top-color.util";

/** 가로 W·세로 H 그림: 맨 위 `top`줄은 `bg`, 그 아래는 사진처럼 섞인 색. `photoFrom`(0~1)부터 오른쪽은 위까지 사진 */
async function banner({
  width = 1600,
  height = 1072,
  top = 200,
  bg,
  photoFrom = 1,
}: {
  width?: number;
  height?: number;
  top?: number;
  bg: [number, number, number];
  photoFrom?: number;
}) {
  const data = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 3;
      const plain = y < top && x < width * photoFrom;
      data[i] = plain ? bg[0] : (x * 7 + y) % 256;
      data[i + 1] = plain ? bg[1] : (x * 13 + y * 3) % 256;
      data[i + 2] = plain ? bg[2] : (x * 3 + y * 11) % 256;
    }
  }
  return sharp(data, { raw: { width, height, channels: 3 } })
    .jpeg({ quality: 90 })
    .toBuffer();
}

const near = (hex: string | null, rgb: [number, number, number]) => {
  expect(hex).toMatch(HEX_COLOR_PATTERN);
  const v = [1, 3, 5].map((i) => parseInt(hex!.slice(i, i + 2), 16));
  v.forEach((c, i) => expect(Math.abs(c - rgb[i])).toBeLessThanOrEqual(3));
};

describe(
  "computeBannerTopColor — 배너 맨 위 줄 대표 색(손님 홈 맨 위 줄·탭 바탕)",
  { timeout: 30_000 },
  () => {
    it("맨 위가 한 색이면 그 색(상용 배너 2: 어두운 갈색)", async () => {
      near(
        await computeBannerTopColor(await banner({ bg: [0x23, 0x1b, 0x18] })),
        [0x23, 0x1b, 0x18],
      );
    });

    it("사진이 오른쪽 위에 닿아도 바탕이 더 많으면 바탕색(상용 배너 1·4)", async () => {
      near(
        await computeBannerTopColor(await banner({ bg: [0xee, 0xea, 0xe6], photoFrom: 0.55 })),
        [0xee, 0xea, 0xe6],
      );
    });

    it("PNG(투명 칸 포함)도 읽는다", async () => {
      const png = await sharp({
        create: {
          width: 400,
          height: 300,
          channels: 4,
          background: { r: 242, g: 243, b: 248, alpha: 1 },
        },
      })
        .png()
        .toBuffer();
      near(await computeBannerTopColor(png), [242, 243, 248]);
    });

    it("그림이 아니면 예외(저장하는 쪽이 null로 처리)", async () => {
      await expect(computeBannerTopColor(Buffer.from("not an image"))).rejects.toThrow();
    });
  },
);

describe("isFetchableBannerImageUrl — 서버는 우리 그림 서버만 받는다", () => {
  it.each([
    ["https://static-production.picakes.com/uploads/a.jpg", true],
    ["https://static-staging.picakes.com/uploads/a.jpg", true],
    ["http://static-production.picakes.com/uploads/a.jpg", false],
    ["https://picakes.com.evil.example/a.jpg", false],
    ["https://evil.example/a.jpg?x=.picakes.com", false],
    ["http://localhost:3000/a.jpg", false],
    ["not a url", false],
  ])("%s → %s", (url, ok) => {
    expect(isFetchableBannerImageUrl(url)).toBe(ok);
  });
});

describe("fetchBannerTopColor", () => {
  afterEach(() => vi.restoreAllMocks());

  it("우리 그림 서버가 아니면 받지 않고 null", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    await expect(fetchBannerTopColor("https://evil.example/a.jpg")).resolves.toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("받은 그림의 맨 위 색", { timeout: 30_000 }, async () => {
    const body = await banner({ bg: [0x24, 0x1b, 0x16], photoFrom: 0.6 });
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(new Uint8Array(body), { headers: { "content-type": "image/jpeg" } }),
    );
    near(
      await fetchBannerTopColor("https://static-production.picakes.com/uploads/a.jpg"),
      [0x24, 0x1b, 0x16],
    );
  });

  it("그림 서버가 실패하면 예외", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("", { status: 404 }));
    await expect(
      fetchBannerTopColor("https://static-production.picakes.com/uploads/a.jpg"),
    ).rejects.toThrow("404");
  });
});
