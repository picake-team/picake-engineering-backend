import { Injectable, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { PrismaService } from "@apps/backend/infra/database/prisma.service";
import { Prisma } from "@apps/backend/infra/database/prisma/generated/client";
import { LoggerUtil } from "@apps/backend/common/utils/logger.util";
import { SentryUtil } from "@apps/backend/common/utils/sentry.util";
import { UploadService } from "@apps/backend/modules/upload/upload.service";

/** 보관 기간(운영자 결정 2026-11-11): 마지막 글 3년, 신고된 대화는 처리 뒤 1년 */
export const CHAT_RETENTION = {
  YEARS_AFTER_LAST_MESSAGE: 3,
  YEARS_AFTER_REPORT_RESOLVED: 1,
  /** 한 번에 지우는 방 수(오래 붙잡지 않게) */
  BATCH: 200,
  /** 하루 한 번 */
  INTERVAL_MS: 24 * 60 * 60 * 1000,
} as const;

function yearsBefore(now: Date, years: number): Date {
  const d = new Date(now);
  d.setUTCFullYear(d.getUTCFullYear() - years);
  return d;
}

/**
 * 채팅 지우기(기획 I-11, 운영자 결정 11-11).
 * - 손님이 탈퇴하면 그 손님의 채팅 글·사진을 바로 지운다. 방은 남겨 가게 쪽에 "탈퇴한 손님"으로 보이고 더는 쓸 수 없다
 * - 하루 한 번: 마지막 글이 3년 지난 방을 지운다. 신고가 처리 중이거나 처리한 지 1년이 안 된 방은 남긴다
 * 사진 파일 지우기에 실패해도 계속한다(탈퇴·정리를 막지 않음).
 */
@Injectable()
export class ChatCleanupService implements OnModuleInit, OnModuleDestroy {
  private timer?: ReturnType<typeof setInterval>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly uploadService: UploadService,
  ) {}

  onModuleInit(): void {
    // 켜질 때도 한 번 돈다. 하루 간격만 두면 하루 안에 다시 배포(재시작)될 때마다 한 번도 돌지 않는다
    // (주문 자동 처리·링크 방문 정리와 같은 방식, 2026-11-12 전체 검토)
    void this.runRetention();
    this.timer = setInterval(() => void this.runRetention(), CHAT_RETENTION.INTERVAL_MS);
  }

  /** 하루 한 번: 보관 기간이 지난 방, 탈퇴한 손님의 신고 보관이 끝난 방. 둘 다 던지지 않는다 */
  private async runRetention(): Promise<void> {
    await this.purgeExpired();
    await this.purgeWithdrawnReported();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /**
   * 보관 기간이 지난 방(글·신고 함께)과 사진을 지운다. 열람 기록(chat_access_logs)은 내용이 없어 남긴다.
   * 실패해도 던지지 않는다.
   * @returns 지운 방 수
   */
  async purgeExpired(now: Date = new Date()): Promise<number> {
    try {
      const lastCutoff = yearsBefore(now, CHAT_RETENTION.YEARS_AFTER_LAST_MESSAGE);
      const reportCutoff = yearsBefore(now, CHAT_RETENTION.YEARS_AFTER_REPORT_RESOLVED);
      const threads = await this.prisma.chatThread.findMany({
        where: {
          OR: [
            { lastMessageAt: { lt: lastCutoff } },
            { lastMessageAt: null, createdAt: { lt: lastCutoff } },
          ],
          reports: {
            none: { OR: [{ status: "OPEN" }, { resolvedAt: { gte: reportCutoff } }] },
          },
        },
        select: { id: true },
        take: CHAT_RETENTION.BATCH,
      });
      if (threads.length === 0) return 0;
      const ids = threads.map((t) => t.id);
      const rows = await this.prisma.chatMessage.findMany({
        where: { threadId: { in: ids } },
        select: { imageUrls: true },
      });
      const { count } = await this.prisma.chatThread.deleteMany({ where: { id: { in: ids } } });
      const urls = rows.flatMap((r) => r.imageUrls);
      const photos = await this.deletePhotos(urls, "retention-purge");
      LoggerUtil.log(
        `[ChatCleanup] 보관 기간 지난 채팅방 ${count}개·사진 ${photos}/${urls.length}장 삭제`,
      );
      return count;
    } catch (e) {
      LoggerUtil.log(
        `[ChatCleanup] 보관 기간 정리 실패: ${e instanceof Error ? e.message : String(e)}`,
      );
      // 상용에서는 LoggerUtil이 찍히지 않아 Sentry로도 남긴다(11-16 검토 — 실패해도 흔적이 없었다)
      SentryUtil.captureException(e, "warning", {
        module: "chat",
        operation: "retention-purge-run",
      });
      return 0;
    }
  }

  async deleteAllForConsumer(
    consumerId: string,
    { now = new Date(), db = this.prisma }: { now?: Date; db?: Prisma.TransactionClient } = {},
  ): Promise<{ messages: number; photoUrls: string[] }> {
    // 신고된 대화는 처리 전이거나 처리 뒤 1년이 안 됐으면 남긴다(P-83, purgeExpired와 같은 규칙).
    // 전에는 탈퇴하면 운영자가 확인하기 전에 증거가 지워졌다(11-15 검토)
    const reportCutoff = yearsBefore(now, CHAT_RETENTION.YEARS_AFTER_REPORT_RESOLVED);
    const threads = await db.chatThread.findMany({
      where: {
        consumerId,
        reports: {
          none: { OR: [{ status: "OPEN" }, { resolvedAt: { gte: reportCutoff } }] },
        },
      },
      select: { id: true },
    });
    if (threads.length === 0) return { messages: 0, photoUrls: [] };
    const wiped = await this.wipeMessages(
      threads.map((t) => t.id),
      db,
    );
    LoggerUtil.log(`[ChatCleanup] 탈퇴로 채팅 글 ${wiped.messages}개 삭제`);
    return wiped;
  }

  /**
   * 탈퇴한 손님의 신고된 대화는 탈퇴 때 남겨 두었다(P-83 — deleteAllForConsumer). 신고를 처리한 지 1년이 지나면 이때 지운다.
   * 전에는 보관 기간 정리(purgeExpired)가 마지막 글 뒤 3년인 방만 골라, 탈퇴한 손님 글·사진이 2년 가까이 더 남았다(12-22 검토).
   * 탈퇴 때 지우다 만 방도 여기서 마저 지운다. 방은 남기고(가게 목록의 "탈퇴한 손님") 글과 사진만. 실패해도 던지지 않는다.
   * @returns 글을 지운 방 수
   */
  async purgeWithdrawnReported(now: Date = new Date()): Promise<number> {
    try {
      const reportCutoff = yearsBefore(now, CHAT_RETENTION.YEARS_AFTER_REPORT_RESOLVED);
      const threads = await this.prisma.chatThread.findMany({
        where: {
          consumer: { withdrawnAt: { not: null } },
          messages: { some: {} },
          reports: {
            none: { OR: [{ status: "OPEN" }, { resolvedAt: { gte: reportCutoff } }] },
          },
        },
        select: { id: true },
        take: CHAT_RETENTION.BATCH,
      });
      if (threads.length === 0) return 0;
      const { messages, photoUrls } = await this.wipeMessages(
        threads.map((t) => t.id),
        this.prisma,
      );
      const photos = await this.deletePhotos(photoUrls, "withdrawn-report-purge");
      LoggerUtil.log(
        `[ChatCleanup] 탈퇴한 손님의 신고 보관이 끝난 방 ${threads.length}개 — 글 ${messages}개·사진 ${photos}/${photoUrls.length}장 삭제`,
      );
      return threads.length;
    } catch (e) {
      LoggerUtil.log(
        `[ChatCleanup] 탈퇴 손님 신고 보관 정리 실패: ${e instanceof Error ? e.message : String(e)}`,
      );
      SentryUtil.captureException(e, "warning", {
        module: "chat",
        operation: "withdrawn-report-purge-run",
      });
      return 0;
    }
  }

  /** 방의 글을 지우고 미리보기를 탈퇴 문구로(방은 남긴다). 사진 파일은 지우지 않고 주소를 돌려준다 */
  private async wipeMessages(
    threadIds: string[],
    db: Prisma.TransactionClient,
  ): Promise<{ messages: number; photoUrls: string[] }> {
    const rows = await db.chatMessage.findMany({
      where: { threadId: { in: threadIds } },
      select: { imageUrls: true },
    });
    const { count } = await db.chatMessage.deleteMany({ where: { threadId: { in: threadIds } } });
    await db.chatThread.updateMany({
      where: { id: { in: threadIds } },
      data: { lastMessagePreview: "손님이 탈퇴해 대화가 지워졌어요" },
    });
    return { messages: count, photoUrls: rows.flatMap((r) => r.imageUrls) };
  }

  /** 사진 파일 지우기. 실패는 Sentry에만 @returns 지운 장수 */
  private async deletePhotos(urls: string[], operation: string): Promise<number> {
    if (urls.length === 0) return 0;
    try {
      return await this.uploadService.deleteFilesByUrl(urls);
    } catch (e) {
      SentryUtil.captureException(e, "warning", { module: "chat", operation });
      return 0;
    }
  }
}
