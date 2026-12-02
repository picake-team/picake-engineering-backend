import { BadRequestException, Injectable, InternalServerErrorException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { S3Client, PutObjectCommand, DeleteObjectCommand } from "@aws-sdk/client-s3";
import {
  encodeUploadKey,
  uploadUrlToKey,
} from "@apps/backend/modules/upload/utils/upload-url.util";
import { FileValidator } from "../utils/file-validator.util";
import { shrinkImage } from "../utils/image-shrink.util";
import { LoggerUtil } from "@apps/backend/common/utils/logger.util";
import { SentryUtil } from "@apps/backend/common/utils/sentry.util";

/** `uploads/1733_ab12cd34.png` → `uploads/1733_ab12cd34.jpg` (사진을 다른 형식으로 줄였을 때) */
export function replaceExtension(key: string, ext: string): string {
  const dot = key.lastIndexOf(".");
  const slash = key.lastIndexOf("/");
  return (dot > slash ? key.slice(0, dot) : key) + ext;
}

/**
 * 업로드 생성 서비스
 *
 * 파일 업로드 관련 도메인 로직을 담당합니다.
 * S3 클라이언트 초기화 및 파일 업로드를 담당합니다.
 */
@Injectable()
export class UploadCreateService {
  private readonly s3Client: S3Client;
  private readonly bucket?: string;
  private readonly region?: string;
  private readonly cloudfrontDomain?: string;

  constructor(private readonly configService: ConfigService) {
    this.region = this.configService.get<string>("AWS_REGION");
    this.bucket = this.configService.get<string>("S3_BUCKET");
    this.cloudfrontDomain = this.configService.get<string>("CLOUDFRONT_DOMAIN");

    if (!this.bucket || !this.region) {
      LoggerUtil.log("S3_BUCKET 또는 AWS_REGION 환경 변수가 설정되어 있지 않습니다.");
      throw new Error("S3_BUCKET 또는 AWS_REGION 환경 변수가 설정되어 있지 않습니다.");
    }

    const accessKeyId = this.configService.get<string>("AWS_ACCESS_KEY_ID");
    const secretAccessKey = this.configService.get<string>("AWS_SECRET_ACCESS_KEY");

    // staging·production 서버는 키 없이 EC2 인스턴스 역할로 올린다(2026-11-18, 루트 접근 키 없애기).
    // 키는 로컬 개발·테스트(.env.development·.env.test)에서만 넣는다. 하나만 있으면 설정 실수라 멈춘다.
    if (Boolean(accessKeyId) !== Boolean(secretAccessKey)) {
      LoggerUtil.log(
        "AWS_ACCESS_KEY_ID와 AWS_SECRET_ACCESS_KEY는 둘 다 넣거나 둘 다 비워야 합니다.",
      );
      throw new Error(
        "AWS_ACCESS_KEY_ID와 AWS_SECRET_ACCESS_KEY는 둘 다 넣거나 둘 다 비워야 합니다.",
      );
    }

    this.s3Client = new S3Client({
      region: this.region,
      // 키가 없으면 SDK 기본 자격 증명 체인(서버에서는 EC2 인스턴스 역할)을 쓴다
      ...(accessKeyId && secretAccessKey ? { credentials: { accessKeyId, secretAccessKey } } : {}),
    });

    LoggerUtil.log(
      `S3 Client 초기화 완료: ${this.region}, Bucket: ${this.bucket}, CloudFront: ${
        this.cloudfrontDomain ? "enabled" : "disabled"
      }, 자격 증명: ${accessKeyId ? "환경 변수 키" : "기본 체인(EC2 역할)"}`,
    );
  }

  /**
   * 파일을 S3에 직접 업로드
   * 백엔드가 파일을 받아서 S3에 업로드하는 방식
   *
   * @param file 업로드할 파일
   * @returns 업로드된 파일의 URL
   */
  async uploadFile(file: { originalname: string; mimetype: string; buffer: Buffer }) {
    // 파일 검증 (크기, 타입, 이름 등)
    const validated = FileValidator.validateFile(file);

    // 저장 전에 사진을 줄인다(긴 변 1600px, 사진 속 정보 지움). 실패하면 원본 그대로(image-shrink.util.ts)
    const shrunk = await shrinkImage(file);
    const uniqueFilename = shrunk
      ? replaceExtension(validated.uniqueFilename, shrunk.ext)
      : validated.uniqueFilename;
    if (shrunk) {
      LoggerUtil.log(
        `사진 줄임: ${file.buffer.length} → ${shrunk.buffer.length} bytes (${file.mimetype} → ${shrunk.mimetype})`,
      );
    }

    try {
      // S3에 업로드
      const command = new PutObjectCommand({
        Bucket: this.bucket,
        Key: uniqueFilename, // 고유 파일명 사용 (경로 탐색 방지 및 중복 방지)
        Body: shrunk?.buffer ?? file.buffer,
        ContentType: shrunk?.mimetype ?? file.mimetype,
        // 파일 이름이 올릴 때마다 새로 생기고(시각_무작위) 같은 주소의 내용이 바뀌지 않으므로 CDN·브라우저가 오래 둔다.
        // 손님 웹은 이 주소를 그대로 받는다(Vercel 사진 변환을 거치지 않음, 2026-12-02)
        CacheControl: "public, max-age=31536000, immutable",
        // 추가 보안 설정
        ServerSideEncryption: "AES256", // S3 서버 측 암호화
      });

      await this.s3Client.send(command);

      // 최종 파일 URL 생성 (특수문자 URL 인코딩)
      // CloudFront가 설정되어 있으면 CloudFront URL 사용, 없으면 S3 URL 사용
      // S3 URL은 슬래시(/)를 경로 구분자로 사용하므로 각 경로 세그먼트를 개별 인코딩
      const encodedKey = encodeUploadKey(uniqueFilename);

      // CloudFront 도메인이 설정되어 있으면 CloudFront URL 사용
      const fileUrl = this.cloudfrontDomain
        ? `https://${this.cloudfrontDomain}/${encodedKey}`
        : `https://${this.bucket}.s3.${this.region}.amazonaws.com/${encodedKey}`;

      LoggerUtil.log(`파일 업로드 완료: ${uniqueFilename} (원본: ${file.originalname})`);

      return fileUrl;
    } catch (error: any) {
      // S3 관련 에러는 내부 서버 에러로 처리
      if (error.name === "S3ServiceException" || error.$metadata?.httpStatusCode >= 500) {
        LoggerUtil.log(`파일 업로드 실패: S3 서버 에러 - error: ${error.message || String(error)}`);
        SentryUtil.captureException(error, "error", {
          module: "upload",
          operation: "s3-put-object",
        });
        throw new InternalServerErrorException("파일 업로드 중 서버 오류가 발생했어요.");
      }

      // 클라이언트 에러는 원본 메시지 유지 (이미 FileValidator에서 로깅됨)
      if (error.name === "BadRequestException" || error instanceof BadRequestException) {
        throw error;
      }

      // 기타 에러는 일반 메시지
      LoggerUtil.log(
        `파일 업로드 실패: 알 수 없는 에러 - error: ${error.message || String(error)}`,
      );
      SentryUtil.captureException(error, "error", {
        module: "upload",
        operation: "upload-file",
      });
      throw new BadRequestException("파일 업로드에 실패했습니다. 파일 형식과 크기를 확인해주세요.");
    }
  }

  /**
   * 이 서비스가 올린 파일을 지운다(탈퇴 때 견적 요청 사진 등). 하나가 실패해도 나머지는 계속 지우고,
   * 실패는 기록만 한다(호출한 일을 막지 않음). 지운 개수를 돌려준다.
   */
  async deleteFilesByUrl(urls: string[]): Promise<number> {
    let deleted = 0;
    for (const url of urls) {
      const key = uploadUrlToKey(url, {
        cloudfrontDomain: this.cloudfrontDomain,
        bucket: this.bucket,
        region: this.region,
      });
      if (!key) continue;
      try {
        await this.s3Client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
        deleted += 1;
      } catch (error) {
        LoggerUtil.log(
          `파일 삭제 실패: ${key} - ${error instanceof Error ? error.message : String(error)}`,
        );
        SentryUtil.captureException(error, "warning", {
          module: "upload",
          operation: "s3-delete-object",
        });
      }
    }
    return deleted;
  }
}
