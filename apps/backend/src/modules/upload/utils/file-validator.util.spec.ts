import { BadRequestException } from "@nestjs/common";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SentryUtil } from "@apps/backend/common/utils/sentry.util";
import { UPLOAD_ERROR_MESSAGES } from "@apps/backend/modules/upload/constants/upload.constants";
import { FileValidator } from "@apps/backend/modules/upload/utils/file-validator.util";

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const GIF = Buffer.from("GIF89a......", "latin1");
const WEBP = Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WEBPVP8 ")]);
const HEIC = Buffer.concat([Buffer.from([0, 0, 0, 0x20]), Buffer.from("ftypheic"), JPEG]);

const check = (originalname: string, mimetype: string, buffer: Buffer) =>
  FileValidator.validateFile({ originalname, mimetype, buffer });

describe("FileValidator — 사진인지는 내용으로 본다", () => {
  afterEach(() => vi.restoreAllMocks());

  it("이름과 내용이 같은 사진", () => {
    expect(check("a.jpeg", "image/jpeg", JPEG)).toMatchObject({ mimetype: "image/jpeg" });
    expect(check("a.png", "image/png", PNG).uniqueFilename).toMatch(
      /^uploads\/\d+_[0-9a-f]{8}\.png$/,
    );
    expect(check("a.gif", "image/gif", GIF).uniqueFilename).toMatch(/\.gif$/);
  });

  it("이름은 .jpg인데 내용은 WebP·PNG인 사진도 받고, 저장은 내용대로(12-23)", () => {
    const webp = check("저장한 케이크.jpg", "image/jpeg", WEBP);
    expect(webp.mimetype).toBe("image/webp");
    expect(webp.uniqueFilename).toMatch(/\.webp$/);
    expect(check("cake.webp", "image/webp", PNG).uniqueFilename).toMatch(/\.png$/);
  });

  it("확장자나 형식을 모르는 사진(안드로이드 앱이 준 이름)도 내용이 사진이면 받는다", () => {
    expect(check("1000012345", "application/octet-stream", JPEG)).toMatchObject({
      mimetype: "image/jpeg",
    });
  });

  it("사진이 아니면 이름을 바꿔도 막고, 파일 이름 없이 형식만 하루 한 번 남긴다", () => {
    const capture = vi.spyOn(SentryUtil, "captureException").mockImplementation(() => undefined);
    const rejected = (name: string, type: string, body: Buffer) =>
      expect(() => check(name, type, body)).toThrow(UPLOAD_ERROR_MESSAGES.NOT_ALLOWED_PHOTO);
    rejected("홍길동.heic", "image/heic", HEIC);
    rejected("홍길동2.heic", "image/heic", HEIC);
    rejected("x.png", "image/png", Buffer.from("<svg onload=alert(1)></svg>"));
    rejected("x.jpg", "image/jpeg", Buffer.from("<!doctype html><script></script>"));
    rejected("x.pdf", "application/pdf", Buffer.from("%PDF-1.7 ........"));
    expect(capture).toHaveBeenCalledTimes(4);
    expect(capture.mock.calls[0][2]).toMatchObject({ ext: ".heic", brand: "heic" });
    expect(JSON.stringify(capture.mock.calls)).not.toContain("홍길동");
  });

  it("점이 든 이름·아무 형식이나 보내도 이름 조각이 기록에 남지 않는다", () => {
    const capture = vi.spyOn(SentryUtil, "captureException").mockImplementation(() => undefined);
    for (const [name, type] of [
      ["2026.12.23 김지수 케이크", "image/jpeg"],
      ["홍길동.010-1234-5678", "x/홍길동"],
    ]) {
      expect(() => check(name, type, Buffer.from("not a photo"))).toThrow(BadRequestException);
    }
    expect(capture.mock.calls.map((c) => c[2])).toEqual([
      expect.objectContaining({ ext: "other", mimetype: "image/jpeg", brand: "none" }),
      expect.objectContaining({ ext: "other", mimetype: "other", brand: "none" }),
    ]);
  });

  it("실행 파일 이름은 내용이 사진이어도 막는다", () => {
    vi.spyOn(SentryUtil, "captureException").mockImplementation(() => undefined);
    expect(() => check("cake.exe", "image/jpeg", JPEG)).toThrow(BadRequestException);
  });

  it("빈 파일·10MB 넘는 파일", () => {
    expect(() => check("a.jpg", "image/jpeg", Buffer.alloc(0))).toThrow("빈 파일");
    const big = Buffer.concat([JPEG, Buffer.alloc(10 * 1024 * 1024)]);
    expect(() => check("a.jpg", "image/jpeg", big)).toThrow(
      "파일이 너무 커요. 10MB 이하로 올려 주세요.",
    );
  });
});
