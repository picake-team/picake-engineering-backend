import { Injectable, NotFoundException, ForbiddenException } from "@nestjs/common";
import { PrismaService } from "@apps/backend/infra/database/prisma.service";
import {
  REVIEW_ERROR_MESSAGES,
  REVIEW_SUCCESS_MESSAGES,
} from "@apps/backend/modules/review/constants/review.constants";
import { LoggerUtil } from "@apps/backend/common/utils/logger.util";
import { SentryUtil } from "@apps/backend/common/utils/sentry.util";
import { UploadService } from "@apps/backend/modules/upload/upload.service";

/**
 * 후기 삭제 서비스
 * 본인이 작성한 후기 삭제 관련 비즈니스 로직을 처리합니다.
 */
@Injectable()
export class ReviewDeleteService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly uploadService: UploadService,
  ) {}

  /**
   * 내 후기 삭제 (사용자용)
   * 본인이 작성한 후기만 삭제할 수 있습니다. 같은 주문으로 다시 쓰지 못하게(P-71) 줄은 남기고, 쓴 글과 사진은 비운다 —
   * 그 전에는 지운 표시만 해서 손님이 지운 글·사진이 그대로 남아 있었다(12-23 검토)
   * @param userId 사용자 ID
   * @param reviewId 후기 ID
   */
  async deleteMyReviewForUser(userId: string, reviewId: string) {
    const review = await this.prisma.productReview.findUnique({
      where: { id: reviewId },
      select: { id: true, consumerId: true, deletedAt: true, imageUrls: true },
    });

    if (!review || review.deletedAt != null) {
      LoggerUtil.log(
        `후기 삭제 실패: 후기를 찾을 수 없음 - userId: ${userId}, reviewId: ${reviewId}`,
      );
      throw new NotFoundException(REVIEW_ERROR_MESSAGES.REVIEW_NOT_FOUND);
    }

    if (review.consumerId !== userId) {
      LoggerUtil.log(`후기 삭제 실패: 본인 후기가 아님 - userId: ${userId}, reviewId: ${reviewId}`);
      throw new ForbiddenException(REVIEW_ERROR_MESSAGES.REVIEW_FORBIDDEN);
    }

    await this.prisma.productReview.update({
      where: { id: reviewId },
      data: { deletedAt: new Date(), content: "", imageUrls: [] },
    });
    void this.deleteFiles(review.imageUrls);

    return { message: REVIEW_SUCCESS_MESSAGES.REVIEW_DELETED };
  }

  /** 사진 파일 지우기는 기다리지 않고, 실패해도 후기는 지워진 것으로 둔다(다른 곳이 쓰는 파일은 지우지 않음) */
  private async deleteFiles(urls: string[]): Promise<void> {
    if (urls.length === 0) return;
    try {
      await this.uploadService.deleteFilesByUrl(urls);
    } catch (error) {
      SentryUtil.captureException(error, "warning", { module: "review", step: "delete-photos" });
    }
  }
}
