import * as crypto from "crypto";
import * as path from "path";
import { BadRequestException } from "@nestjs/common";
import { LoggerUtil } from "@apps/backend/common/utils/logger.util";
import { SentryUtil } from "@apps/backend/common/utils/sentry.util";
import { UPLOAD_CONSTANTS, UPLOAD_ERROR_MESSAGES } from "../constants/upload.constants";

/** 받는 사진 형식. 저장하는 확장자·Content-Type은 파일 내용으로 정한다 */
const PHOTO_TYPES = {
  jpeg: { ext: ".jpg", mimetype: "image/jpeg" },
  png: { ext: ".png", mimetype: "image/png" },
  gif: { ext: ".gif", mimetype: "image/gif" },
  webp: { ext: ".webp", mimetype: "image/webp" },
} as const;
type PhotoType = keyof typeof PHOTO_TYPES;

const startsWith = (buffer: Buffer, bytes: number[], offset = 0) =>
  buffer.length >= offset + bytes.length && bytes.every((b, i) => buffer[offset + i] === b);

/** 파일 앞머리(매직 바이트)로 본 사진 형식. 받는 사진이 아니면 null */
export function detectPhotoType(buffer: Buffer): PhotoType | null {
  if (startsWith(buffer, [0xff, 0xd8, 0xff])) return "jpeg";
  if (startsWith(buffer, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "png";
  // GIF87a·GIF89a
  if (
    startsWith(buffer, [0x47, 0x49, 0x46, 0x38]) &&
    (buffer[4] === 0x37 || buffer[4] === 0x39) &&
    buffer[5] === 0x61
  ) {
    return "gif";
  }
  // RIFF....WEBP
  if (
    startsWith(buffer, [0x52, 0x49, 0x46, 0x46]) &&
    startsWith(buffer, [0x57, 0x45, 0x42, 0x50], 8)
  ) {
    return "webp";
  }
  return null;
}

/** 같은 까닭의 거절은 하루 한 번만 Sentry에(상용은 서버 기록을 남기지 않아 어떤 사진이 막히는지 알 길이 이것뿐) */
const REJECT_REPORT_INTERVAL_MS = 24 * 60 * 60 * 1000;
/**
 * 기록에는 아는 값만 적고 나머지는 other. 점이 든 이름("2026.12.23 김지수 케이크")은 확장자 자리에 이름이 오고, 형식은 보내는 쪽이
 * 마음대로 적을 수 있다 — 개인정보와 끝없이 늘어나는 기록을 막는다
 */
const KNOWN_REJECTED = {
  ext: /^\.(heic|heif|avif|bmp|tiff?|svg|ico|jxl|psd|ai|pdf|docx?|xlsx?|pptx?|hwpx?|zip|txt|html?|mp4|mov|webm|avi|dng|raw|jpe?g|png|gif|webp)$/,
  mimetype:
    /^(image\/(heic|heif|avif|bmp|tiff|svg\+xml|jxl|jpe?g|png|gif|webp)|video\/(mp4|quicktime|webm)|application\/(pdf|zip|octet-stream)|text\/(plain|html))$/,
};

function rejectPhoto(ext: string, mimetype: string, buffer: Buffer): never {
  // HEIC·AVIF·동영상은 "....ftyp<종류>"로 시작한다. 파일 이름은 남기지 않는다(개인정보가 들 수 있음)
  const brand = startsWith(buffer, [0x66, 0x74, 0x79, 0x70], 4)
    ? buffer.toString("latin1", 8, 12).replace(/[^a-z0-9]/gi, "")
    : "none";
  const why = {
    ext: ext ? (KNOWN_REJECTED.ext.test(ext) ? ext : "other") : "none",
    mimetype: KNOWN_REJECTED.mimetype.test(mimetype) ? mimetype : "other",
    brand: /^(heic|heix|hevc|mif1|msf1|avif|avis|isom|mp4[12]|qt)$/.test(brand)
      ? brand
      : brand === "none"
        ? "none"
        : "other",
  };
  LoggerUtil.log(`올릴 수 없는 사진 - ${JSON.stringify(why)}`);
  SentryUtil.captureExceptionThrottled(
    `upload-rejected:${why.ext}:${why.mimetype}:${why.brand}`,
    REJECT_REPORT_INTERVAL_MS,
    new Error("올릴 수 없는 사진 형식"),
    "warning",
    { module: "upload", operation: "reject-photo", ...why },
  );
  throw new BadRequestException(UPLOAD_ERROR_MESSAGES.NOT_ALLOWED_PHOTO);
}

/**
 * 파일 검증 유틸리티
 */
export class FileValidator {
  /**
   * 올린 파일이 받을 수 있는 사진인지 보고, 저장할 이름과 Content-Type을 돌려준다.
   * 이름·브라우저가 말한 형식이 아니라 **내용**으로 정한다 — 사이트에서 받은 사진은 이름은 .jpg인데 내용은 WebP인 일이 흔하고,
   * 확장자가 없는 이름을 주는 안드로이드 앱도 있어 멀쩡한 사진이 "올릴 수 없어요"로 막혔다(12-23 검토).
   * 저장하는 형식도 내용대로라 이름만 바꾼 HTML·SVG가 그 형식으로 열릴 일은 없다.
   */
  static validateFile(file: { originalname: string; mimetype: string; buffer: Buffer }): {
    uniqueFilename: string;
    mimetype: string;
  } {
    // 기본 필수 필드 검증
    if (!file || !file.originalname || !file.buffer || !file.mimetype) {
      LoggerUtil.log(
        `파일 검증 실패: 필수 필드 없음 - hasFile: ${!!file}, hasOriginalname: ${!!file?.originalname}, hasBuffer: ${!!file?.buffer}, hasMimetype: ${!!file?.mimetype}`,
      );
      throw new BadRequestException("파일 정보가 올바르지 않아요.");
    }
    if (file.buffer.length > UPLOAD_CONSTANTS.MAX_FILE_SIZE) {
      throw new BadRequestException(UPLOAD_ERROR_MESSAGES.FILE_TOO_LARGE);
    }
    if (file.buffer.length === 0) {
      throw new BadRequestException("빈 파일은 업로드할 수 없어요.");
    }

    const ext = path.extname(file.originalname).toLowerCase();
    const type = detectPhotoType(file.buffer);
    if (!type || UPLOAD_CONSTANTS.BLOCKED_EXTENSIONS.includes(ext)) {
      rejectPhoto(ext, file.mimetype, file.buffer);
    }

    // 원본 이름은 쓰지 않는다(경로 탐색·개인정보). 시각_무작위라 기존 파일과 겹치지 않는다
    const name = `${Date.now()}_${crypto.randomBytes(4).toString("hex")}${PHOTO_TYPES[type].ext}`;
    return {
      uniqueFilename: `${UPLOAD_CONSTANTS.UPLOAD_DIRECTORY}/${name}`,
      mimetype: PHOTO_TYPES[type].mimetype,
    };
  }
}
