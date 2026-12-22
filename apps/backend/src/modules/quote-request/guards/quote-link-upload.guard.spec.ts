import { describe, expect, it, vi } from "vitest";
import { ForbiddenException, type ExecutionContext } from "@nestjs/common";
import { GUARDS_METADATA } from "@nestjs/common/constants";
import type { QuoteService } from "@apps/backend/modules/quote-request/services/quote.service";
import { QuoteLinkUploadGuard } from "@apps/backend/modules/quote-request/guards/quote-link-upload.guard";
import { ConsumerQuoteLinkController } from "@apps/backend/apis/consumer/controllers/quote-link.controller";

function contextWithToken(token: string | undefined): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => ({ params: token === undefined ? {} : { token } }) }),
  } as unknown as ExecutionContext;
}

describe("QuoteLinkUploadGuard — 견적 링크 사진은 파일을 받기 전에 링크부터 확인(12-22 검토)", () => {
  it("링크가 사진을 받을 수 있으면 통과한다", async () => {
    const assertLinkCanUpload = vi.fn().mockResolvedValue(undefined);
    const guard = new QuoteLinkUploadGuard({ assertLinkCanUpload } as unknown as QuoteService);
    await expect(guard.canActivate(contextWithToken("tok-1"))).resolves.toBe(true);
    expect(assertLinkCanUpload).toHaveBeenCalledWith("tok-1");
  });

  it("가짜·끝난 링크면 그 오류로 막는다", async () => {
    const assertLinkCanUpload = vi.fn().mockRejectedValue(new ForbiddenException("x"));
    const guard = new QuoteLinkUploadGuard({ assertLinkCanUpload } as unknown as QuoteService);
    await expect(guard.canActivate(contextWithToken("nope"))).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it("사진 올리기 경로에 붙어 있다(가드는 multer 인터셉터보다 먼저 돈다)", () => {
    const guards = Reflect.getMetadata(
      GUARDS_METADATA,
      ConsumerQuoteLinkController.prototype.upload,
    ) as unknown[];
    expect(guards).toContain(QuoteLinkUploadGuard);
  });
});
