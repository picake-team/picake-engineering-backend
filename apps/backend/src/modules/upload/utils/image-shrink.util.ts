import type { Sharp, SharpOptions } from "sharp";

import { LoggerUtil } from "@apps/backend/common/utils/logger.util";
import { SentryUtil } from "@apps/backend/common/utils/sentry.util";

/**
 * 올린 사진을 저장하기 전에 줄인다(2026-12-02 운영자 "Vercel 사진 변환은 안 쓴다").
 *
 * 손님 웹은 사진을 CDN(static*.picakes.com) 원본 그대로 보여 준다(`next.config.ts` images.unoptimized). 그래서 원본이
 * 휴대폰 사진(4000px·3~10MB) 그대로면 손님이 그만큼 받는다. 여기서 한 번 줄여 두면 모든 화면·앱이 작은 사진을 받는다.
 *
 * - 긴 변을 `MAX_SIDE`로 줄인다(더 작으면 키우지 않음). 430 폭 휴대폰 3배 화면(1290px)을 채우고 Claude 사진 읽기 권장(1568px)과도 맞다.
 * - 휴대폰이 적어 둔 회전 방향대로 돌려 저장하고, 사진 속 정보(EXIF — 찍은 곳 GPS·기기)를 지운다.
 * - JPEG·WebP는 같은 형식으로, 투명한 곳이 없는 PNG(사진·배너·화면 캡처)는 JPEG로 바꾼다. 투명한 PNG(가게 로고 등)는 PNG로 둔다.
 * - GIF·움직이는 WebP는 건드리지 않는다(첫 장면만 남으므로).
 * - 줄인 것이 원본보다 크고 원본에 사진 속 정보도 없으면 원본을 그대로 쓴다.
 * - 줄이다 실패하면(깨진 파일, 너무 큰 그림, sharp를 못 불러옴) 원본을 그대로 올린다 — 업로드는 막지 않는다.
 *
 * 서버가 t4g.small(메모리 2GB)이라 sharp 캐시를 끄고 한 장에 스레드 하나만 쓴다.
 */
export const IMAGE_SHRINK = {
  MAX_SIDE: 1600,
  JPEG_QUALITY: 80,
  WEBP_QUALITY: 80,
  /**
   * 목록·작은 칸용 사진의 짧은 변. 칸은 정사각형으로 잘라 보이므로 짧은 변이 칸 너비를 채워야 한다 —
   * 두 칸짜리 목록에서 화면 3배 휴대폰(칸 180px × 3 = 540)·PC 고해상도(295px × 2 = 590)까지 흐리지 않다
   */
  SMALL_SHORT_SIDE: 600,
  /** 이보다 큰 그림(가로×세로)은 줄이지 않고 원본을 둔다. 5천만 화소 휴대폰 사진까지는 줄인다 */
  MAX_INPUT_PIXELS: 60_000_000,
} as const;

export interface ShrunkImage {
  buffer: Buffer;
  mimetype: string;
  /** 저장할 파일 확장자(점 포함): `.jpg`·`.png`·`.webp` */
  ext: string;
}

type SharpFactory = (input?: Buffer, options?: SharpOptions) => Sharp;

let sharpLoading: Promise<SharpFactory | null> | null = null;

/** sharp는 처음 쓸 때 불러온다. 못 불러와도 서버는 켜지고 사진은 원본으로 올라간다(배너 맨 위 색도 이것을 쓴다) */
export function loadSharp(): Promise<SharpFactory | null> {
  sharpLoading ??= import("sharp")
    .then((mod) => {
      const sharp = mod.default;
      sharp.cache(false);
      sharp.concurrency(1);
      return sharp as SharpFactory;
    })
    .catch((error: unknown) => {
      LoggerUtil.log(
        `사진 줄이기 준비 실패(sharp) — 원본으로 올립니다: ${error instanceof Error ? error.message : String(error)}`,
      );
      SentryUtil.captureException(error, "error", { module: "upload", operation: "sharp-load" });
      return null;
    });
  return sharpLoading;
}

/**
 * 사진을 줄인다. 줄이지 않고 원본을 그대로 쓸 때는 null.
 */
export async function shrinkImage(file: {
  mimetype: string;
  buffer: Buffer;
}): Promise<ShrunkImage | null> {
  if (!["image/jpeg", "image/jpg", "image/png", "image/webp"].includes(file.mimetype)) return null;

  const sharp = await loadSharp();
  if (!sharp) return null;

  try {
    const options: SharpOptions = { limitInputPixels: IMAGE_SHRINK.MAX_INPUT_PIXELS };
    const meta = await sharp(file.buffer, options).metadata();
    if ((meta.pages ?? 1) > 1) return null;

    let pipeline = sharp(file.buffer, options).rotate().resize({
      width: IMAGE_SHRINK.MAX_SIDE,
      height: IMAGE_SHRINK.MAX_SIDE,
      fit: "inside",
      withoutEnlargement: true,
    });

    let out: Omit<ShrunkImage, "buffer">;
    if (meta.format === "webp") {
      pipeline = pipeline.webp({ quality: IMAGE_SHRINK.WEBP_QUALITY });
      out = { mimetype: "image/webp", ext: ".webp" };
    } else if (
      meta.format === "png" &&
      meta.hasAlpha &&
      !(await sharp(file.buffer, options).stats()).isOpaque
    ) {
      pipeline = pipeline.png({ compressionLevel: 9 });
      out = { mimetype: "image/png", ext: ".png" };
    } else if (meta.format === "png" || meta.format === "jpeg") {
      // 투명한 곳이 없는 PNG는 JPEG로(상용 배너 PNG 935KB → 72KB). 투명 칸만 있고 다 불투명한 PNG도 여기
      pipeline = pipeline.flatten({ background: "#ffffff" }).jpeg({
        quality: IMAGE_SHRINK.JPEG_QUALITY,
        mozjpeg: true,
      });
      out = { mimetype: "image/jpeg", ext: ".jpg" };
    } else {
      return null;
    }

    const buffer = await pipeline.toBuffer();
    if (buffer.length >= file.buffer.length && !meta.exif) return null;
    return { buffer, ...out };
  } catch (error) {
    LoggerUtil.log(
      `사진 줄이기 실패 — 원본으로 올립니다: ${error instanceof Error ? error.message : String(error)}`,
    );
    SentryUtil.captureException(error, "warning", { module: "upload", operation: "image-shrink" });
    return null;
  }
}

/**
 * 목록·작은 칸에 쓰는 작은 사진(짧은 변 600)을 만든다(12-23 검토 — 상품 목록이 1600px 원본을 그대로 받아, 상품이 많은 가게면
 * 한 화면에 몇 MB였다). 저장할 사진(이미 줄인 것)을 같은 형식으로 한 번 더 줄인다.
 * 원본이 이미 작거나, 줄여도 별로 안 작아지거나, 움직이는 사진·줄이기 실패(깨진 사진 — shrinkImage가 이미 남김)면 null.
 * 그때는 큰 사진만 쓴다.
 */
export async function makeSmallImage(stored: {
  mimetype: string;
  buffer: Buffer;
}): Promise<Buffer | null> {
  if (!["image/jpeg", "image/png", "image/webp"].includes(stored.mimetype)) return null;
  const sharp = await loadSharp();
  if (!sharp) return null;
  try {
    const options: SharpOptions = { limitInputPixels: IMAGE_SHRINK.MAX_INPUT_PIXELS };
    const meta = await sharp(stored.buffer, options).metadata();
    if ((meta.pages ?? 1) > 1) return null;
    if (Math.min(meta.width ?? 0, meta.height ?? 0) <= IMAGE_SHRINK.SMALL_SHORT_SIDE) return null;
    const resized = sharp(stored.buffer, options).rotate().resize({
      width: IMAGE_SHRINK.SMALL_SHORT_SIDE,
      height: IMAGE_SHRINK.SMALL_SHORT_SIDE,
      fit: "outside",
    });
    const small = await (
      stored.mimetype === "image/webp"
        ? resized.webp({ quality: IMAGE_SHRINK.WEBP_QUALITY })
        : stored.mimetype === "image/png"
          ? resized.png({ compressionLevel: 9 })
          : resized.jpeg({ quality: IMAGE_SHRINK.JPEG_QUALITY, mozjpeg: true })
    ).toBuffer();
    return small.length < stored.buffer.length * 0.8 ? small : null;
  } catch {
    return null;
  }
}
