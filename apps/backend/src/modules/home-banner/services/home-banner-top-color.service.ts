import { Injectable } from "@nestjs/common";
import { LoggerUtil } from "@apps/backend/common/utils/logger.util";
import { SentryUtil } from "@apps/backend/common/utils/sentry.util";
import { PrismaService } from "@apps/backend/infra/database/prisma.service";
import { fetchBannerTopColor } from "@apps/backend/modules/home-banner/utils/banner-top-color.util";

/** 채우지 못한 배너는 이만큼 지난 뒤에 다시 해 본다(손님 목록을 부를 때마다 그림을 받지 않게) */
const RETRY_AFTER_MS = 10 * 60 * 1000;

/**
 * 배너 그림 맨 위 색(`topColor`)을 계산해 저장한다.
 * - 배너를 만들거나 그림을 바꿀 때: 저장 전에 계산(실패하면 null로 저장하고 아래에서 다시)
 * - 손님이 목록을 부를 때 색이 빈 배너가 있으면: 응답은 기다리지 않고 뒤에서 채운다(이 칸이 생기기 전에 올린 배너 포함)
 */
@Injectable()
export class HomeBannerTopColorService {
  private readonly running = new Set<string>();
  private readonly failedAt = new Map<string, number>();

  constructor(private readonly prisma: PrismaService) {}

  /** 그림 주소의 맨 위 색. 실패하면 null(배너 저장은 막지 않는다) */
  async forImageUrl(imageUrl: string): Promise<string | null> {
    try {
      return await fetchBannerTopColor(imageUrl);
    } catch (error) {
      this.report(error, imageUrl);
      return null;
    }
  }

  /** 색이 빈 배너를 뒤에서 채운다(기다리지 않음) */
  fillMissingInBackground(rows: { id: string; imageUrl: string; topColor: string | null }[]): void {
    const now = Date.now();
    for (const row of rows) {
      if (row.topColor || this.running.has(row.id)) continue;
      const failedAt = this.failedAt.get(row.id);
      if (failedAt && now - failedAt < RETRY_AFTER_MS) continue;
      this.running.add(row.id);
      void this.fill(row.id, row.imageUrl).finally(() => this.running.delete(row.id));
    }
  }

  private async fill(id: string, imageUrl: string): Promise<void> {
    try {
      const topColor = await fetchBannerTopColor(imageUrl);
      if (!topColor) {
        this.failedAt.set(id, Date.now());
        return;
      }
      // 그 사이 그림이 바뀌었으면 옛 그림 색을 넣지 않는다
      await this.prisma.homeBanner.updateMany({
        where: { id, imageUrl, topColor: null },
        data: { topColor },
      });
      this.failedAt.delete(id);
    } catch (error) {
      this.failedAt.set(id, Date.now());
      this.report(error, imageUrl);
    }
  }

  private report(error: unknown, imageUrl: string): void {
    LoggerUtil.log(
      `배너 맨 위 색 계산 실패(${imageUrl}): ${error instanceof Error ? error.message : String(error)}`,
    );
    SentryUtil.captureException(error, "warning", {
      module: "home-banner",
      operation: "top-color",
    });
  }
}
