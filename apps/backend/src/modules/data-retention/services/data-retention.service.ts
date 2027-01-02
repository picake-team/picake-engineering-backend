import { Injectable, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { Prisma } from "@apps/backend/infra/database/prisma/generated/client";
import { PrismaService } from "@apps/backend/infra/database/prisma.service";
import { LoggerUtil } from "@apps/backend/common/utils/logger.util";
import { SentryUtil } from "@apps/backend/common/utils/sentry.util";
import { ADMIN_PERMISSION_ROUTES } from "@apps/backend/modules/admin-access-log/constants/admin-access-log.constants";
import { cleanUpAiConnections } from "@apps/backend/modules/ai-connect/utils/ai-connection.util";
import {
  DATA_RETENTION,
  EMPTIED_STORE_BUSINESS_NO,
} from "@apps/backend/modules/data-retention/constants/data-retention.constants";
import { separateWithdrawnOrderContacts } from "@apps/backend/modules/data-retention/utils/withdrawn-order-contact.util";
import { emptyWithdrawnStores } from "@apps/backend/modules/data-retention/utils/withdrawn-store.util";
import { NOT_DEMO_STORE_WHERE } from "@apps/backend/modules/store/constants/store.constants";
import { UploadService } from "@apps/backend/modules/upload/upload.service";

function before(now: Date, { years = 0, months = 0 }: { years?: number; months?: number }): Date {
  const d = new Date(now);
  d.setUTCFullYear(d.getUTCFullYear() - years);
  d.setUTCMonth(d.getUTCMonth() - months);
  return d;
}

/**
 * 보관 기간이 지난 기록을 하루 한 번(켜질 때도 한 번) 지운다. 처리방침·약관이 약속한 기간을 코드로 지키는 곳이다.
 * 한 가지가 실패해도 나머지는 하고, 실패는 Sentry로 남긴다.
 */
@Injectable()
export class DataRetentionService implements OnModuleInit, OnModuleDestroy {
  private timer?: ReturnType<typeof setInterval>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly uploadService: UploadService,
  ) {}

  onModuleInit(): void {
    void this.runOnce();
    this.timer = setInterval(() => void this.runOnce(), DATA_RETENTION.INTERVAL_MS);
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** @returns 하는 일마다 정리한 수(실패한 일은 -1) */
  async runOnce(now: Date = new Date()): Promise<Record<string, number>> {
    const jobs: Record<string, () => Promise<number>> = {
      // 탈퇴할 때 바로 옮긴다. 여기서는 이 표가 생기기 전에 탈퇴한 손님의 주문을 마저 옮긴다
      withdrawnOrders: () =>
        this.prisma.$transaction((tx) =>
          separateWithdrawnOrderContacts(tx, { consumer: { withdrawnAt: { not: null } } }),
        ),
      orderContacts: async () =>
        (await this.prisma.withdrawnOrderContact.deleteMany({ where: { keepUntil: { lt: now } } }))
          .count,
      withdrawnStores: () => this.emptyExpiredStores(now),
      locationLogs: async () =>
        (
          await this.prisma.locationUsageLog.deleteMany({
            where: { usedAt: { lt: before(now, { months: DATA_RETENTION.LOCATION_LOG_MONTHS }) } },
          })
        ).count,
      expiredTokens: async () =>
        (await this.prisma.revokedToken.deleteMany({ where: { expiresAt: { lt: now } } })).count,
      aiConnections: () =>
        cleanUpAiConnections(this.prisma, now, before(now, { years: DATA_RETENTION.AI_LOG_YEARS })),
      actAsLogs: async () =>
        (
          await this.prisma.adminActAsSession.deleteMany({
            where: { startedAt: { lt: before(now, { years: DATA_RETENTION.ACT_AS_LOG_YEARS }) } },
          })
        ).count,
      adminAccessLogs: async () =>
        (
          await this.prisma.adminAccessLog.deleteMany({
            where: {
              createdAt: { lt: before(now, { years: DATA_RETENTION.ADMIN_ACCESS_LOG_YEARS }) },
              NOT: {
                createdAt: {
                  gte: before(now, { years: DATA_RETENTION.ADMIN_PERMISSION_LOG_YEARS }),
                },
                method: { notIn: ["GET", "HEAD"] },
                OR: ADMIN_PERMISSION_ROUTES.map((route) => ({ route: { startsWith: route } })),
              },
            },
          })
        ).count,
    };
    const result: Record<string, number> = {};
    for (const [name, run] of Object.entries(jobs)) {
      try {
        result[name] = await run();
      } catch (error) {
        result[name] = -1;
        SentryUtil.captureException(error, "warning", {
          module: "data-retention",
          operation: name,
        });
      }
    }
    if (Object.values(result).some((count) => count !== 0)) {
      LoggerUtil.log(`[DataRetention] ${JSON.stringify(result)}`);
    }
    return result;
  }

  /** 탈퇴한 사장님의 스토어 가운데 마지막 거래가 5년 지난 곳을 비운다 */
  private async emptyExpiredStores(now: Date): Promise<number> {
    const recent = { gte: before(now, { years: DATA_RETENTION.ORDER_RECORD_YEARS }) };
    const where: Prisma.StoreWhereInput = {
      AND: [NOT_DEMO_STORE_WHERE, { businessNo: { not: EMPTIED_STORE_BUSINESS_NO } }],
      seller: { withdrawnAt: { not: null } },
      orders: {
        none: { OR: [{ createdAt: recent }, { pickupDate: recent }, { canceledAt: recent }] },
      },
    };
    const stores = await this.prisma.store.findMany({ where, select: { id: true } });
    if (stores.length === 0) return 0;
    const photoUrls = await this.prisma.$transaction((tx) =>
      emptyWithdrawnStores(
        tx,
        stores.map((s) => s.id),
      ),
    );
    if (photoUrls.length > 0) await this.uploadService.deleteFilesByUrl(photoUrls);
    return stores.length;
  }
}
