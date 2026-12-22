import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ConfigService } from "@nestjs/config";

const s3Constructed: unknown[] = [];
const s3Sent: Array<{ input: Record<string, unknown> }> = [];
/** 있으면 S3 send가 이 오류로 실패한다 */
let s3Failure: unknown = null;

vi.mock("@aws-sdk/client-s3", () => ({
  S3Client: class {
    constructor(config: unknown) {
      s3Constructed.push(config);
    }
    send = vi.fn(async (command: { input: Record<string, unknown> }) => {
      if (s3Failure) throw s3Failure;
      s3Sent.push(command);
    });
  },
  PutObjectCommand: class {
    constructor(public input: Record<string, unknown>) {}
  },
  DeleteObjectCommand: class {},
}));

import sharp from "sharp";
import {
  UploadCreateService,
  replaceExtension,
} from "@apps/backend/modules/upload/services/upload-create.service";

function config(values: Record<string, string | undefined>): ConfigService {
  return { get: (key: string) => values[key] } as unknown as ConfigService;
}

const base = { AWS_REGION: "ap-northeast-2", S3_BUCKET: "picake-uploads-staging-apne2" };

describe("UploadCreateService 자격 증명(서버는 키 없이 EC2 역할)", () => {
  beforeEach(() => {
    s3Constructed.length = 0;
  });

  it("키가 없으면 credentials를 넘기지 않아 SDK 기본 체인(EC2 인스턴스 역할)을 쓴다", () => {
    new UploadCreateService(config(base));
    expect(s3Constructed).toHaveLength(1);
    expect(s3Constructed[0]).toEqual({ region: "ap-northeast-2" });
  });

  it("키가 둘 다 있으면(로컬 개발·테스트) 그 키를 쓴다", () => {
    new UploadCreateService(
      config({ ...base, AWS_ACCESS_KEY_ID: "AKIATEST", AWS_SECRET_ACCESS_KEY: "secret" }),
    );
    expect(s3Constructed[0]).toEqual({
      region: "ap-northeast-2",
      credentials: { accessKeyId: "AKIATEST", secretAccessKey: "secret" },
    });
  });

  it("키가 하나만 있으면 설정 실수로 보고 멈춘다", () => {
    expect(
      () => new UploadCreateService(config({ ...base, AWS_ACCESS_KEY_ID: "AKIATEST" })),
    ).toThrow(/둘 다/);
    expect(
      () => new UploadCreateService(config({ ...base, AWS_SECRET_ACCESS_KEY: "secret" })),
    ).toThrow(/둘 다/);
    expect(s3Constructed).toHaveLength(0);
  });

  it("버킷·리전이 없으면 예전처럼 멈춘다", () => {
    expect(() => new UploadCreateService(config({ AWS_REGION: "ap-northeast-2" }))).toThrow(
      /S3_BUCKET/,
    );
  });
});

describe("UploadCreateService.uploadFile — 사진을 줄여 저장(2026-12-02 Vercel 사진 변환 끔)", () => {
  beforeEach(() => {
    s3Sent.length = 0;
  });

  it("큰 PNG 사진은 JPEG로 줄여 .jpg 이름으로, CDN이 오래 두게 올린다", async () => {
    const service = new UploadCreateService(
      config({ ...base, CLOUDFRONT_DOMAIN: "static-staging.picakes.com" }),
    );
    const buffer = await sharp({
      create: { width: 3000, height: 2000, channels: 3, background: "#c08060" },
    })
      .png()
      .toBuffer();

    const url = await service.uploadFile({
      originalname: "배너.png",
      mimetype: "image/png",
      buffer,
    });

    expect(url).toMatch(/^https:\/\/static-staging\.picakes\.com\/uploads\/\d+_[0-9a-f]{8}\.jpg$/);
    const input = s3Sent[0].input;
    expect(input.Key).toMatch(/^uploads\/\d+_[0-9a-f]{8}\.jpg$/);
    expect(input.ContentType).toBe("image/jpeg");
    expect(input.CacheControl).toBe("public, max-age=31536000, immutable");
    const meta = await sharp(input.Body as Buffer).metadata();
    expect([meta.format, meta.width, meta.height]).toEqual(["jpeg", 1600, 1067]);
  });

  it("줄이지 못하는 파일(GIF)은 원본 그대로 원래 이름·형식으로 올린다", async () => {
    const service = new UploadCreateService(config(base));
    const buffer = await sharp({
      create: { width: 20, height: 20, channels: 3, background: "#000000" },
    })
      .gif()
      .toBuffer();

    await service.uploadFile({ originalname: "a.gif", mimetype: "image/gif", buffer });

    const input = s3Sent[0].input;
    expect(input.Key).toMatch(/\.gif$/);
    expect(input.ContentType).toBe("image/gif");
    expect(input.Body).toBe(buffer);
  });

  it("S3가 권한(403)이나 연결 끊김으로 실패하면 '파일 형식과 크기 확인'(400)이 아니라 서버 오류(500)로 알린다(12-22 검토)", async () => {
    const service = new UploadCreateService(config(base));
    const buffer = await sharp({
      create: { width: 20, height: 20, channels: 3, background: "#000000" },
    })
      .gif()
      .toBuffer();
    const file = { originalname: "a.gif", mimetype: "image/gif", buffer };
    try {
      s3Failure = Object.assign(new Error("Access Denied"), {
        name: "AccessDenied",
        $metadata: { httpStatusCode: 403 },
      });
      await expect(service.uploadFile(file)).rejects.toMatchObject({ status: 500 });
      s3Failure = Object.assign(new Error("socket hang up"), { name: "TimeoutError" });
      await expect(service.uploadFile(file)).rejects.toMatchObject({ status: 500 });
    } finally {
      s3Failure = null;
    }
    // 파일 탓은 그대로 400
    await expect(
      service.uploadFile({
        originalname: "a.gif",
        mimetype: "image/gif",
        buffer: Buffer.from("x"),
      }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it("확장자만 바꾼다(폴더 이름의 점은 건드리지 않음)", () => {
    expect(replaceExtension("uploads/1733_ab12cd34.png", ".jpg")).toBe("uploads/1733_ab12cd34.jpg");
    expect(replaceExtension("uploads/1733_ab12cd34.JPEG", ".jpg")).toBe(
      "uploads/1733_ab12cd34.jpg",
    );
    expect(replaceExtension("up.loads/1733_ab12cd34", ".jpg")).toBe("up.loads/1733_ab12cd34.jpg");
  });
});
