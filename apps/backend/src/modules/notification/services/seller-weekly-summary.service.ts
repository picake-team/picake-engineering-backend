import { Injectable, OnModuleDestroy, OnModuleInit } from "@nestjs/common";

import { PrismaService } from "@apps/backend/infra/database/prisma.service";
import {
  NotificationAppSurface,
  NotificationCategory,
  Prisma,
} from "@apps/backend/infra/database/prisma/generated/client";
import { kstClock } from "@apps/backend/common/utils/kst-clock.util";
import { LoggerUtil } from "@apps/backend/common/utils/logger.util";
import { SentryUtil } from "@apps/backend/common/utils/sentry.util";
import { SellerFcmPushService } from "@apps/backend/modules/fcm/services/seller-fcm-push.service";
import {
  FCM_ANDROID_CHANNEL_ID,
  FCM_PUSH_TYPE,
  buildSellerVisitorStatisticsPath,
} from "@apps/backend/modules/fcm/types/fcm-push.types";
import { NotificationGateway } from "@apps/backend/modules/notification/gateways/notification.gateway";
import { NotificationService } from "@apps/backend/modules/notification/services/notification.service";
import { withSellerStorePrefix } from "@apps/backend/modules/notification/utils/seller-order-notification-copy.util";
import {
  kstYmdRangeToUtcBounds,
  mondayOfYmd,
  shiftYmd,
} from "@apps/backend/modules/statistics/common/utils/statistics-datetime.util";
import {
  countNewLikes,
  countReservations,
  countStoreVisits,
  findVisitCountedFrom,
} from "@apps/backend/modules/statistics/seller/utils/seller-visitor-statistics-queries.util";
import {
  CUSTOMER_LISTED_STORE_WHERE,
  NOT_SAMPLE_STORE_WHERE,
} from "@apps/backend/modules/store/constants/store.constants";

/** 보내는 시간대(Asia/Seoul). 월요일 10시에 보내고, 서버가 늦게 떠도 13시 전에만 보낸다 */
export const WEEKLY_SUMMARY_START_HOUR_KST = 10;
export const WEEKLY_SUMMARY_END_HOUR_KST = 13;

type WeeklySummaryStore = { id: string; name: string; sellerId: string };

/** "지난주 방문한 손님 12명" / "상품 조회 31회 · 새 좋아요 4개 · 예약 신청 2건" */
export function buildWeeklySummaryCopy(totals: {
  visitors: number;
  productViews: number;
  newLikes: number;
  reservations: number;
}): { title: string; body: string } {
  const count = (value: number, unit: string) => `${value.toLocaleString("ko-KR")}${unit}`;
  return {
    title: `지난주 방문한 손님 ${count(totals.visitors, "명")}`,
    body: [
      `상품 조회 ${count(totals.productViews, "회")}`,
      `새 좋아요 ${count(totals.newLikes, "개")}`,
      `예약 신청 ${count(totals.reservations, "건")}`,
    ].join(" · "),
  };
}

/**
 * 사장님 주간 통계 알림(기획 I-119).
 *
 * 매주 월요일 10시부터, 지난주(월~일)에 온 손님이 있는 스토어마다 한 번 알립니다. 사장님 화면 알림 목록에 남기고
 * 휴대폰으로도 보내며, 누르면 통계 "손님" 탭의 그 주가 열립니다. 숫자는 통계 화면과 같은 방법으로 셉니다.
 * 스토어마다 알림 설정에서 끌 수 있고(기본 켬), 한 주에 한 번만 보내려고 보낸 월요일을 알림 설정 행에 적어 둡니다.
 */
@Injectable()
export class SellerWeeklySummaryService implements OnModuleInit, OnModuleDestroy {
  private timer?: ReturnType<typeof setInterval>;
  private readonly intervalMs = 5 * 60 * 1000;

  constructor(
    private readonly prisma: PrismaService,
    private readonly notificationService: NotificationService,
    private readonly gateway: NotificationGateway,
    private readonly sellerPush: SellerFcmPushService,
  ) {}

  onModuleInit(): void {
    void this.runOnce();
    this.timer = setInterval(() => void this.runOnce(), this.intervalMs);
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /**
   * 지금이 보내는 시간대면, 이번 주에 아직 보내지 않은 스토어에 보냅니다. 실패해도 예외를 던지지 않습니다.
   * @returns 보낸 스토어 수
   */
  async runOnce(now: Date = new Date()): Promise<{ sentStores: number }> {
    const { dateKey: today, hour } = kstClock(now);
    if (
      mondayOfYmd(today) !== today ||
      hour < WEEKLY_SUMMARY_START_HOUR_KST ||
      hour >= WEEKLY_SUMMARY_END_HOUR_KST
    ) {
      return { sentStores: 0 };
    }

    let sentStores = 0;
    try {
      for (const store of await this.findStores(today)) {
        if (await this.sendToStore(store, today)) sentStores += 1;
      }
    } catch (e) {
      this.report(e, "run-once");
    }
    return { sentStores };
  }

  /** 지난주에 방문 기록이 있고 아직 보내지 않은 스토어. 세기 시작한 주는 일부만 세어 적게 보이므로 그다음 주부터 보낸다 */
  private async findStores(monday: string): Promise<WeeklySummaryStore[]> {
    const lastMonday = shiftYmd(monday, -7);
    const countedFrom = await findVisitCountedFrom(this.prisma, { store: NOT_SAMPLE_STORE_WHERE });
    if (countedFrom === null || countedFrom >= lastMonday) return [];

    const { start, end } = kstYmdRangeToUtcBounds(lastMonday, shiftYmd(monday, -1));
    return this.prisma.store.findMany({
      where: {
        // 예시 데이터 가게와 정지·탈퇴한 사장님에게는 보내지 않는다
        ...CUSTOMER_LISTED_STORE_WHERE,
        visits: { some: { createdAt: { gte: start, lte: end } } },
        // 꺼 두었거나 오늘 이미 보낸 스토어
        notificationPreferences: {
          none: {
            appSurface: NotificationAppSurface.SELLER_WEB,
            OR: [{ weeklySummaryEnabled: false }, { weeklySummarySentOn: monday }],
          },
        },
      },
      select: { id: true, name: true, sellerId: true },
    });
  }

  /** 한 스토어가 실패해도 다음 스토어로 넘어간다 */
  private async sendToStore(store: WeeklySummaryStore, monday: string): Promise<boolean> {
    try {
      const startDate = shiftYmd(monday, -7);
      const endDate = shiftYmd(monday, -1);
      const scope = { storeId: store.id, ...kstYmdRangeToUtcBounds(startDate, endDate) };
      const [{ visitors, productViews }, newLikes, reservations, sellerStoreCount] =
        await Promise.all([
          countStoreVisits(this.prisma, scope),
          countNewLikes(this.prisma, scope),
          countReservations(this.prisma, scope),
          this.prisma.store.count({
            where: { sellerId: store.sellerId, ...NOT_SAMPLE_STORE_WHERE },
          }),
        ]);
      if (visitors === 0) return false;

      const copy = buildWeeklySummaryCopy({ visitors, productViews, newLikes, reservations });
      await this.notificationService.getOrCreatePreferenceSellerWeb(store.sellerId, store.id);
      // 보냈다고 적는 것과 알림을 함께 남긴다. 사이에 실패하거나 서버가 꺼지면 둘 다 없던 일이 되어 5분 뒤 다시 보낸다
      const item = await this.prisma.$transaction(async (tx) =>
        (await this.claimWeek(tx, store, monday))
          ? this.notificationService.createSellerWebStoreNotification(
              {
                recipientUserId: store.sellerId,
                storeId: store.id,
                category: NotificationCategory.STATISTICS,
                ...copy,
              },
              tx,
            )
          : null,
      );
      if (!item) return false;
      this.gateway.emitSellerNotification(store.sellerId, item);
      await this.sellerPush.sendToSeller({
        sellerId: store.sellerId,
        title: withSellerStorePrefix(copy.title, store.name, sellerStoreCount),
        body: copy.body,
        data: {
          type: FCM_PUSH_TYPE.SELLER_WEEKLY_SUMMARY,
          storeId: store.id,
          path: buildSellerVisitorStatisticsPath(store.id, startDate, endDate),
        },
        androidChannelId: FCM_ANDROID_CHANNEL_ID.ORDER_NOTIFICATION,
      });
      return true;
    } catch (e) {
      this.report(e, "send-to-store", store.id);
      return false;
    }
  }

  /** 켜 둔 스토어면 보낸 월요일을 적는다. 이미 적혀 있으면(서버가 동시에 돌아도) false */
  private async claimWeek(
    tx: Prisma.TransactionClient,
    store: WeeklySummaryStore,
    monday: string,
  ): Promise<boolean> {
    const claimed = await tx.userNotificationPreference.updateMany({
      where: {
        sellerId: store.sellerId,
        storeId: store.id,
        appSurface: NotificationAppSurface.SELLER_WEB,
        weeklySummaryEnabled: true,
        OR: [{ weeklySummarySentOn: null }, { weeklySummarySentOn: { not: monday } }],
      },
      data: { weeklySummarySentOn: monday },
    });
    return claimed.count === 1;
  }

  private report(e: unknown, operation: string, storeId?: string): void {
    LoggerUtil.log(
      `[SellerWeeklySummary] 실패 ${operation}${storeId ? ` store=${storeId}` : ""}: ${e instanceof Error ? e.message : String(e)}`,
    );
    SentryUtil.captureException(e, "error", { module: "seller-weekly-summary", operation });
  }
}
