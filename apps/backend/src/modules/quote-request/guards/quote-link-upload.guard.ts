import { CanActivate, ExecutionContext, Injectable } from "@nestjs/common";
import { QuoteService } from "@apps/backend/modules/quote-request/services/quote.service";

/**
 * 견적 링크 사진 올리기: 링크가 지금 사진을 받을 수 있는지(받는 중이거나 대화가 열림) 파일을 읽기 전에 확인한다.
 * 로그인 없는 경로라, 전에는 FileInterceptor(multer)가 10MB를 메모리에 다 받은 뒤에야 가짜 링크를 거절했다
 * (가드 → 인터셉터 → 핸들러 순서, 12-22 검토).
 */
@Injectable()
export class QuoteLinkUploadGuard implements CanActivate {
  constructor(private readonly quoteService: QuoteService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<{ params?: { token?: string } }>();
    await this.quoteService.assertLinkCanUpload(req.params?.token ?? "");
    return true;
  }
}
