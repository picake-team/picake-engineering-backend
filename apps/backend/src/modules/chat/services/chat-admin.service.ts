import { cutText } from "@apps/backend/common/utils/storable-text.util";
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { PrismaService } from "@apps/backend/infra/database/prisma.service";
import {
  CHAT_ERROR_MESSAGES,
  CHAT_HIDDEN_PREVIEW,
} from "@apps/backend/modules/chat/constants/chat.constants";
import {
  AdminChatReportListQueryDto,
  AdminChatReportResolveDto,
} from "@apps/backend/modules/chat/dto/chat.dto";
import {
  DEMO_STORE_BUSINESS_NO,
  SAMPLE_STORE_BUSINESS_NOS,
} from "@apps/backend/modules/store/constants/store.constants";

const HOUR_MS = 60 * 60 * 1000;

/** 예시 스토어의 방 */
const DEMO_STORE_THREAD_WHERE = { shop: { store: { businessNo: DEMO_STORE_BUSINESS_NO } } };

/**
 * 관리자 채팅(기획 I-11): 신고 목록·상세·처리, 매일 브리핑 숫자.
 * 운영자는 신고된 대화만 열고, 열 때마다 기록을 남긴다(처리방침 제9조 개정안).
 */
@Injectable()
export class ChatAdminService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * 매일 브리핑용 숫자(hq `오늘 · 매일 브리핑`, 기획 I-11 "운영자는 브리핑으로만 본다"). 대화 내용은 없다.
   * - 처리할 신고 수와 가장 오래된 신고 시각(24시간 안 처리)
   * - 손님 글에 스토어가 아직 답하지 않은 방: 스토어별 수와 24시간 넘은 수(차단·탈퇴 방, 심사용 가게·예시 스토어는 뺌)
   * - 최근 24시간 글 수·새 방 수
   */
  async summary(now: Date = new Date()) {
    const dayAgo = new Date(now.getTime() - 24 * HOUR_MS);
    const [openReports, oldestReport, awaiting, messages24h, threads24h] = await Promise.all([
      this.prisma.chatReport.count({ where: { status: "OPEN" } }),
      this.prisma.chatReport.findFirst({
        where: { status: "OPEN" },
        orderBy: { createdAt: "asc" },
        select: { createdAt: true },
      }),
      this.prisma.chatThread.findMany({
        where: {
          lastMessageSender: "CONSUMER",
          blockedByShopAt: null,
          blockedByConsumerAt: null,
          consumer: { withdrawnAt: null },
          shop: { store: { businessNo: { notIn: SAMPLE_STORE_BUSINESS_NOS } } },
        },
        select: { lastMessageAt: true, shop: { select: { storeId: true, name: true } } },
      }),
      // 예시 스토어를 열 때 만드는 예시 대화(글 3·방 1)는 세지 않는다. 입점 전 가게(스토어 없음) 방은 센다
      this.prisma.chatMessage.count({
        where: { createdAt: { gte: dayAgo }, NOT: { thread: DEMO_STORE_THREAD_WHERE } },
      }),
      this.prisma.chatThread.count({
        where: { createdAt: { gte: dayAgo }, NOT: DEMO_STORE_THREAD_WHERE },
      }),
    ]);
    const byStore = new Map<
      string,
      { storeId: string; storeName: string; awaiting: number; over24h: number }
    >();
    for (const t of awaiting) {
      if (!t.shop.storeId) continue;
      const row = byStore.get(t.shop.storeId) ?? {
        storeId: t.shop.storeId,
        storeName: t.shop.name,
        awaiting: 0,
        over24h: 0,
      };
      row.awaiting += 1;
      if (t.lastMessageAt && t.lastMessageAt < dayAgo) row.over24h += 1;
      byStore.set(t.shop.storeId, row);
    }
    return {
      openReports,
      oldestOpenReportAt: oldestReport?.createdAt.toISOString() ?? null,
      awaitingReplyByStore: [...byStore.values()].sort(
        (a, b) => b.over24h - a.over24h || b.awaiting - a.awaiting,
      ),
      messagesLast24h: messages24h,
      newThreadsLast24h: threads24h,
    };
  }

  async listReports(query: AdminChatReportListQueryDto) {
    const rows = await this.prisma.chatReport.findMany({
      where: query.status ? { status: query.status } : {},
      orderBy: { createdAt: "desc" },
      take: 100,
      select: {
        id: true,
        reason: true,
        reporter: true,
        status: true,
        createdAt: true,
        resolvedAt: true,
        thread: { select: { id: true, shop: { select: { name: true } } } },
      },
    });
    return {
      reports: rows.map((r) => ({
        id: r.id,
        reason: r.reason,
        reporter: r.reporter,
        status: r.status,
        createdAt: r.createdAt.toISOString(),
        resolvedAt: r.resolvedAt?.toISOString() ?? null,
        threadId: r.thread.id,
        shopName: r.thread.shop.name,
      })),
    };
  }

  /** 신고 상세 — 신고된 메시지 앞뒤 대화(최근 50개). 열 때마다 열람 기록 */
  async getReport(adminId: string, reportId: string) {
    const report = await this.prisma.chatReport.findUnique({
      where: { id: reportId },
      select: {
        id: true,
        reason: true,
        reporter: true,
        detail: true,
        status: true,
        resolution: true,
        messageId: true,
        createdAt: true,
        resolvedAt: true,
        threadId: true,
        thread: {
          select: {
            consumer: { select: { id: true, nickname: true } },
            shop: { select: { name: true, storeId: true } },
          },
        },
      },
    });
    if (!report) throw new NotFoundException(CHAT_ERROR_MESSAGES.REPORT_NOT_FOUND);
    await this.prisma.chatAccessLog.create({
      data: { adminId, threadId: report.threadId, reportId: report.id },
    });
    const messages = await this.prisma.chatMessage.findMany({
      where: { threadId: report.threadId },
      orderBy: { createdAt: "desc" },
      take: 50,
      select: {
        id: true,
        sender: true,
        kind: true,
        text: true,
        maskedText: true,
        imageUrls: true,
        hiddenAt: true,
        createdAt: true,
      },
    });
    return {
      id: report.id,
      reason: report.reason,
      reporter: report.reporter,
      detail: report.detail,
      status: report.status,
      resolution: report.resolution,
      messageId: report.messageId,
      createdAt: report.createdAt.toISOString(),
      resolvedAt: report.resolvedAt?.toISOString() ?? null,
      threadId: report.threadId,
      consumerId: report.thread.consumer.id,
      consumerNickname: report.thread.consumer.nickname,
      shopName: report.thread.shop.name,
      storeId: report.thread.shop.storeId,
      // 운영자는 원문을 본다(거르기 전 글). 가린 글도 그대로 보여 준다
      messages: messages.reverse().map((m) => ({
        id: m.id,
        sender: m.sender,
        kind: m.kind,
        text: m.text,
        maskedText: m.maskedText,
        imageUrls: m.imageUrls,
        hidden: !!m.hiddenAt,
        createdAt: m.createdAt.toISOString(),
      })),
    };
  }

  async resolveReport(adminId: string, reportId: string, dto: AdminChatReportResolveDto) {
    const report = await this.prisma.chatReport.findUnique({
      where: { id: reportId },
      select: { id: true, messageId: true, threadId: true, status: true },
    });
    if (!report) throw new NotFoundException(CHAT_ERROR_MESSAGES.REPORT_NOT_FOUND);
    // 이미 처리한 신고를 다시 보내면(응답이 늦어 두 번 누름 등) 처리 결과·처리한 사람이 "0개 가림"으로 덮이던 것(11-15 검토)
    if (report.status !== "OPEN") throw new ConflictException("이미 처리한 신고예요.");
    let ids: string[] = [];
    if (dto.action === "HIDE_MESSAGE") {
      ids = dto.messageIds?.length
        ? [...new Set(dto.messageIds)]
        : report.messageId
          ? [report.messageId]
          : [];
      if (ids.length === 0) {
        throw new BadRequestException("가릴 메시지를 대화에서 골라 주세요.");
      }
    }
    // 신고를 먼저 잡고(열린 것만) 그 안에서 가린다. 두 곳(두 탭)에서 같이 처리하면 예전에는 가리는 쪽이 메시지를 먼저
    // 가린 뒤 기록 경쟁에서 져 409를 받아, 가려졌는데 기록은 "그대로 둠"·다른 관리자로 남았다(12-22 검토)
    await this.prisma.$transaction(async (tx) => {
      const now = new Date();
      const { count: claimed } = await tx.chatReport.updateMany({
        where: { id: report.id, status: "OPEN" },
        data: { status: "RESOLVED", resolvedByAdminId: adminId, resolvedAt: now },
      });
      if (claimed === 0) throw new ConflictException("이미 처리한 신고예요.");
      let hidden = 0;
      if (dto.action === "HIDE_MESSAGE") {
        // 이 방의 메시지만 가린다(다른 방 id를 넣어도 바뀌지 않음)
        const r = await tx.chatMessage.updateMany({
          where: { id: { in: ids }, threadId: report.threadId, hiddenAt: null },
          data: { hiddenAt: now },
        });
        hidden = r.count;
        // 가린 글이 그 방의 마지막 글이면 목록 미리보기에도 남지 않게 바꾼다(손님·사장님 목록 둘 다)
        if (hidden > 0) {
          const latest = await tx.chatMessage.findFirst({
            where: { threadId: report.threadId },
            orderBy: { createdAt: "desc" },
            select: { hiddenAt: true },
          });
          if (latest?.hiddenAt) {
            await tx.chatThread.update({
              where: { id: report.threadId },
              data: { lastMessagePreview: CHAT_HIDDEN_PREVIEW },
            });
          }
        }
      }
      await tx.chatReport.update({
        where: { id: report.id },
        data: {
          resolution: cutText(
            [
              dto.action === "HIDE_MESSAGE" ? `메시지 ${hidden}개 가림` : "그대로 둠",
              dto.note?.trim(),
            ]
              .filter(Boolean)
              .join(" · "),
            200,
          ),
        },
      });
    });
    return this.getReport(adminId, reportId);
  }
}
