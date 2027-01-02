import { BadRequestException, Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { userPage } from "@apps/backend/modules/ai-connect/constants/ai-connect.constants";
import { UploadService } from "@apps/backend/modules/upload/upload.service";

const FILE_NAME = /^[a-z0-9]+(-[a-z0-9]+)*\.(jpg|png|webp)$/;
const TIMEOUT_MS = 10_000;

/**
 * 케이크 디자인 모음 사진을 견적 요청의 참고 사진으로 옮긴다. 화면에서는 손님 휴대폰이 내려받아 올리지만
 * AI로 보낼 때는 휴대폰이 없어 서버가 한다. 우리 사이트의 디자인 사진만 가져온다
 */
@Injectable()
export class DesignPhotoService {
  constructor(
    private readonly config: ConfigService,
    private readonly uploads: UploadService,
  ) {}

  async copy(file: string): Promise<string> {
    if (!FILE_NAME.test(file)) throw new BadRequestException("디자인 사진을 찾지 못했어요.");
    const response = await fetch(userPage(this.config, `/images/designs/${file}`), {
      signal: AbortSignal.timeout(TIMEOUT_MS),
      redirect: "error",
    }).catch(() => null);
    const mimetype = response?.headers.get("content-type") ?? "";
    if (!response?.ok || !mimetype.startsWith("image/")) {
      throw new BadRequestException("디자인 사진을 가져오지 못했어요. 잠시 뒤 다시 해 주세요.");
    }
    const buffer = Buffer.from(await response.arrayBuffer());
    return this.uploads.uploadFile({ originalname: file, mimetype, buffer });
  }
}
