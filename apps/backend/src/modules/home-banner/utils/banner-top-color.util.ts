import { loadSharp } from "@apps/backend/modules/upload/utils/image-shrink.util";
import {
  encodeUploadKey,
  isUploadKey,
  uploadUrlOptionsFromEnv,
  uploadUrlToKey,
  type UploadUrlOptions,
} from "@apps/backend/modules/upload/utils/upload-url.util";

/**
 * 배너 그림 맨 위 줄의 대표 색(2026-12-06 운영자: 손님 홈 맨 위 줄·탭 바탕이 지금 배너 색을 따라간다).
 *
 * 그림을 가로 `WIDTH`로 줄여 맨 위 `ROWS`줄에서 가장 많은 색(빨강·초록·파랑을 16단계씩 묶음)을 고르고, 그 묶음의 평균을
 * `#RRGGBB`로 낸다. 사진이 맨 위 한쪽에 닿아도 바탕이 더 많으면 바탕색이 나온다(12-06 상용 배너: 바탕만인 두 장은 100%,
 * 사진이 오른쪽 위에 닿은 두 장도 바탕이 45%로 가장 많음).
 *
 * 손님 화면이 그림 서버(CloudFront)에서 직접 읽으면 CORS 머리말이 저장돼 있지 않은 때가 있어(12-06 확인) 서버가 계산해 둔다.
 */
export const BANNER_TOP_COLOR = {
  WIDTH: 160,
  ROWS: 3,
  FETCH_TIMEOUT_MS: 5_000,
  /** 이보다 큰 파일은 받지 않는다(올린 배너는 1600px로 줄여 저장돼 보통 수백 KB) */
  MAX_BYTES: 15 * 1024 * 1024,
} as const;

export const HEX_COLOR_PATTERN = /^#[0-9A-F]{6}$/;

/** 맨 위 줄 대표 색. 그림을 읽지 못하면 null */
export async function computeBannerTopColor(buffer: Buffer): Promise<string | null> {
  const sharp = await loadSharp();
  if (!sharp) return null;
  const { data, info } = await sharp(buffer, { limitInputPixels: 60_000_000 })
    .rotate()
    .resize({ width: BANNER_TOP_COLOR.WIDTH })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const rows = Math.min(BANNER_TOP_COLOR.ROWS, info.height);
  const channels = info.channels;
  const buckets = new Map<number, { n: number; r: number; g: number; b: number }>();
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < info.width; x++) {
      const i = (y * info.width + x) * channels;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
      const bucket = buckets.get(key) ?? { n: 0, r: 0, g: 0, b: 0 };
      bucket.n += 1;
      bucket.r += r;
      bucket.g += g;
      bucket.b += b;
      buckets.set(key, bucket);
    }
  }
  let best: { n: number; r: number; g: number; b: number } | undefined;
  for (const bucket of buckets.values()) if (!best || bucket.n > best.n) best = bucket;
  if (!best) return null;
  const { n, r, g, b } = best;
  return `#${[r, g, b]
    .map((sum) =>
      Math.round(sum / n)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")
    .toUpperCase()}`;
}

/**
 * 서버가 받아 올 주소. 관리자가 넣은 주소를 그대로 부르지 않고(SSRF), 업로드 API가 올린 파일(`uploads/<한 조각>`)이면
 * 그 키를 이 서버 설정의 그림 서버(CloudFront) 주소에 붙여 다시 만든다. 우리 업로드 파일이 아니면 null
 */
export function bannerImageFetchUrl(
  imageUrl: string,
  opts: UploadUrlOptions = uploadUrlOptionsFromEnv(),
): string | null {
  if (!opts.cloudfrontDomain) return null;
  const key = uploadUrlToKey(imageUrl, opts);
  if (!key || !isUploadKey(key)) return null;
  return `https://${opts.cloudfrontDomain}/${encodeUploadKey(key)}`;
}

/** 그림을 받아 와 맨 위 색을 계산한다. 우리 업로드 파일이 아니면 null, 받기·읽기에 실패하면 예외 */
export async function fetchBannerTopColor(
  imageUrl: string,
  opts?: UploadUrlOptions,
): Promise<string | null> {
  const fetchUrl = bannerImageFetchUrl(imageUrl, opts);
  if (!fetchUrl) return null;
  const response = await fetch(fetchUrl, {
    signal: AbortSignal.timeout(BANNER_TOP_COLOR.FETCH_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`배너 그림 받기 실패 HTTP ${response.status}`);
  const length = Number(response.headers.get("content-length") ?? 0);
  if (length > BANNER_TOP_COLOR.MAX_BYTES) throw new Error(`배너 그림이 너무 큼 ${length}`);
  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.length > BANNER_TOP_COLOR.MAX_BYTES)
    throw new Error(`배너 그림이 너무 큼 ${buffer.length}`);
  return computeBannerTopColor(buffer);
}
