import sharp from "sharp";
import { describe, expect, it } from "vitest";

import { IMAGE_SHRINK, shrinkImage } from "@apps/backend/modules/upload/utils/image-shrink.util";

/** 사진처럼 색이 섞인 그림(단색은 너무 잘 줄어 실제와 다르다) */
function noisy(width: number, height: number, channels: 3 | 4 = 3, alpha = 255) {
  const data = Buffer.alloc(width * height * channels);
  for (let i = 0; i < data.length; i += channels) {
    const p = i / channels;
    data[i] = (p * 7) % 256;
    data[i + 1] = (p * 13 + (p % width)) % 256;
    data[i + 2] = (p * 3 + Math.floor(p / width)) % 256;
    if (channels === 4) data[i + 3] = alpha;
  }
  return sharp(data, { raw: { width, height, channels } });
}

// 큰 그림을 만들고 줄이느라 다른 테스트와 같이 돌면 5초를 넘길 수 있다
describe(
  "shrinkImage — 올린 사진을 저장 전에 줄인다(2026-12-02 Vercel 사진 변환 끔)",
  { timeout: 30_000 },
  () => {
    it("큰 휴대폰 사진은 긴 변 1600px JPEG로 줄인다", async () => {
      const buffer = await noisy(3200, 2400).jpeg({ quality: 95 }).toBuffer();

      const out = await shrinkImage({ mimetype: "image/jpeg", buffer });

      expect(out).not.toBeNull();
      const meta = await sharp(out!.buffer).metadata();
      expect([meta.width, meta.height]).toEqual([IMAGE_SHRINK.MAX_SIDE, 1200]);
      expect(meta.format).toBe("jpeg");
      expect(out!.mimetype).toBe("image/jpeg");
      expect(out!.ext).toBe(".jpg");
      expect(out!.buffer.length).toBeLessThan(buffer.length);
    });

    it("휴대폰이 적어 둔 회전 방향대로 돌려 저장하고, 찍은 곳 같은 사진 속 정보는 지운다", async () => {
      const buffer = await noisy(400, 200)
        .jpeg({ quality: 30 })
        .withMetadata({ orientation: 6 })
        .withExif({ IFD0: { Copyright: "picake-test" } })
        .toBuffer();
      expect((await sharp(buffer).metadata()).exif).toBeDefined();

      const out = await shrinkImage({ mimetype: "image/jpeg", buffer });

      // 작은 사진이라 크기는 그대로지만 정보가 있으니 바꾼 것을 쓴다
      expect(out).not.toBeNull();
      const meta = await sharp(out!.buffer).metadata();
      expect([meta.width, meta.height]).toEqual([200, 400]);
      expect(meta.exif).toBeUndefined();
      expect(meta.orientation).toBeUndefined();
    });

    it("투명한 곳이 없는 PNG(배너·캡처)는 JPEG로 바꾼다", async () => {
      const buffer = await noisy(1672, 984).png().toBuffer();

      const out = await shrinkImage({ mimetype: "image/png", buffer });

      expect(out?.mimetype).toBe("image/jpeg");
      expect(out?.ext).toBe(".jpg");
      expect((await sharp(out!.buffer).metadata()).format).toBe("jpeg");
      expect(out!.buffer.length).toBeLessThan(buffer.length);
    });

    it("투명 칸만 있고 실제로는 다 불투명한 PNG도 JPEG로 바꾼다", async () => {
      const buffer = await noisy(800, 600, 4, 255).png().toBuffer();

      const out = await shrinkImage({ mimetype: "image/png", buffer });

      expect(out?.mimetype).toBe("image/jpeg");
    });

    it("투명한 PNG(가게 로고 등)는 투명한 채로 PNG로 둔다", async () => {
      const buffer = await noisy(2400, 2400, 4, 128).png({ compressionLevel: 0 }).toBuffer();

      const out = await shrinkImage({ mimetype: "image/png", buffer });

      expect(out?.mimetype).toBe("image/png");
      expect(out?.ext).toBe(".png");
      const meta = await sharp(out!.buffer).metadata();
      expect(meta.hasAlpha).toBe(true);
      expect([meta.width, meta.height]).toEqual([1600, 1600]);
    });

    it("WebP는 WebP로 줄인다", async () => {
      const buffer = await noisy(1200, 2000).webp({ quality: 90 }).toBuffer();

      const out = await shrinkImage({ mimetype: "image/webp", buffer });

      expect(out?.mimetype).toBe("image/webp");
      expect(out?.ext).toBe(".webp");
      const meta = await sharp(out!.buffer).metadata();
      expect([meta.width, meta.height]).toEqual([960, 1600]);
    });

    it("이미 작고 사진 속 정보도 없는 사진은 원본을 그대로 둔다(다시 압축하면 커지는 경우)", async () => {
      const buffer = await noisy(120, 90).jpeg({ quality: 20 }).toBuffer();

      expect(await shrinkImage({ mimetype: "image/jpeg", buffer })).toBeNull();
    });

    it("GIF는 건드리지 않는다", async () => {
      const buffer = await noisy(300, 300).gif().toBuffer();

      expect(await shrinkImage({ mimetype: "image/gif", buffer })).toBeNull();
    });

    it("깨진 파일이면 원본으로 올리도록 null(업로드를 막지 않는다)", async () => {
      const good = await noisy(800, 600).jpeg().toBuffer();
      const broken = good.subarray(0, 200);

      expect(await shrinkImage({ mimetype: "image/jpeg", buffer: broken })).toBeNull();
    });

    it("너무 큰 그림(화소 한도 넘음)은 줄이지 않고 원본으로 둔다", async () => {
      // 실제 화소를 만들지 않고 머리만 큰 PNG(가로·세로만 큼) — 한도를 넘으면 sharp가 읽기를 거절한다
      const huge = await sharp({
        create: { width: 10000, height: 7000, channels: 3, background: "#ffffff" },
      })
        .png({ compressionLevel: 9 })
        .toBuffer();

      expect(await shrinkImage({ mimetype: "image/png", buffer: huge })).toBeNull();
    });
  },
);
