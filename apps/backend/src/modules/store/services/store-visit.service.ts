import { Injectable, NotFoundException, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { LoggerUtil } from "@apps/backend/common/utils/logger.util";
import { SentryUtil } from "@apps/backend/common/utils/sentry.util";
import { PrismaService } from "@apps/backend/infra/database/prisma.service";
import {
  StoreVisitKind,
  StoreVisitSource,
} from "@apps/backend/infra/database/prisma/generated/client";
import { PRODUCT_ERROR_MESSAGES } from "@apps/backend/modules/product/constants/product.constants";
import {
  CUSTOMER_VIEWABLE_STORE_WHERE,
  STORE_ERROR_MESSAGES,
} from "@apps/backend/modules/store/constants/store.constants";
import {
  STORE_VISIT_RETENTION_DAYS,
  STORE_VISIT_TEAM_CONSUMERS_ENV,
} from "@apps/backend/modules/store/constants/store-visit.constants";
import { RecordStoreVisitRequestDto } from "@apps/backend/modules/store/dto/store-visit.dto";
import {
  PERSON_SELECT,
  isCrawlerUserAgent,
  isSamePerson,
  storeVisitSlot,
  storeVisitorKey,
  type PersonIdentity,
} from "@apps/backend/modules/store/utils/store-visit.util";

const DAY_MS = 24 * 60 * 60 * 1000;

/** 누가 보냈는지. 사장님·로봇을 빼는 데만 쓰고 저장하지 않는다 */
export type StoreVisitRequester = { consumerId?: string; userAgent?: string };

/**
 * 손님이 스토어·상품 화면에서 한 일을 센다(기획 I-119 사장님 통계).
 *
 * 손님 웹이 화면을 열거나 예약·견적·문의를 누를 때 부른다. 한 기기가 30분 안에 같은 일을 또 하면 한 번이고,
 * 사장님(같은 사람으로 로그인했거나 사장님 화면을 쓰는 브라우저)·Picake 운영자·검색 로봇은 세지 않는다.
 * 숫자는 `SellerVisitorStatisticsService`가 만든다. 링크 보내기 창의 숫자(StoreLinkStatsService)는 따로 센다.
 */
@Injectable()
export class StoreVisitService implements OnModuleInit, OnModuleDestroy {
  private timer?: ReturnType<typeof setInterval>;
  private readonly cleanupIntervalMs = 6 * 60 * 60 * 1000;
  private readonly teamConsumerIds: ReadonlySet<string>;

  constructor(
    private readonly prisma: PrismaService,
    configService: ConfigService,
  ) {
    this.teamConsumerIds = new Set(
      (configService.get<string>(STORE_VISIT_TEAM_CONSUMERS_ENV) ?? "")
        .split(",")
        .map((id) => id.trim())
        .filter(Boolean),
    );
  }

  onModuleInit(): void {
    void this.deleteExpiredVisits();
    this.timer = setInterval(() => void this.deleteExpiredVisits(), this.cleanupIntervalMs);
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** 190일 지난 기록을 지운다. 실패해도 던지지 않는다. @returns 지운 줄 수 */
  async deleteExpiredVisits(now: Date = new Date()): Promise<number> {
    try {
      const { count } = await this.prisma.storeVisit.deleteMany({
        where: { createdAt: { lt: new Date(now.getTime() - STORE_VISIT_RETENTION_DAYS * DAY_MS) } },
      });
      if (count > 0) LoggerUtil.log(`[StoreVisit] 오래된 방문 기록 ${count}줄 지움`);
      return count;
    } catch (e) {
      LoggerUtil.log(
        `[StoreVisit] 오래된 방문 기록 지우기 실패: ${e instanceof Error ? e.message : String(e)}`,
      );
      SentryUtil.captureException(e, "warning", {
        module: "store",
        operation: "visit-retention",
      });
      return 0;
    }
  }

  /** 손님이 열 수 있는 스토어에서 한 일만 남긴다(예시·탈퇴 스토어는 손님 화면이 없다) */
  async recordVisit(
    storeId: string,
    dto: RecordStoreVisitRequestDto,
    requester: StoreVisitRequester = {},
    now: Date = new Date(),
  ): Promise<void> {
    if (isCrawlerUserAgent(requester.userAgent)) return;

    const store = await this.prisma.store.findFirst({
      where: { id: storeId, ...CUSTOMER_VIEWABLE_STORE_WHERE },
      select: { id: true, seller: { select: PERSON_SELECT } },
    });
    if (!store) throw new NotFoundException(STORE_ERROR_MESSAGES.NOT_FOUND);

    const visitorKey = storeVisitorKey(storeId, dto.visitorKey);
    if (dto.ownDevice || (await this.isOwnPerson(requester.consumerId, store.seller))) {
      await this.markOwnDevice(storeId, visitorKey, now);
      return;
    }
    const ownDevice = await this.prisma.storeVisit.findFirst({
      where: { storeId, visitorKey, kind: StoreVisitKind.OWN_DEVICE },
      select: { id: true },
    });
    if (ownDevice) return;

    if (dto.productId) {
      const product = await this.prisma.product.findFirst({
        where: { id: dto.productId, storeId },
        select: { id: true },
      });
      if (!product) throw new NotFoundException(PRODUCT_ERROR_MESSAGES.NOT_FOUND);
    }

    const visit = {
      storeId,
      visitorKey,
      kind: dto.kind,
      productId: dto.productId ?? "",
      slot: storeVisitSlot(now),
    };
    const { count } = await this.prisma.storeVisit.createMany({
      data: [{ ...visit, source: dto.source ?? null, createdAt: now }],
      skipDuplicates: true,
    });
    // 홈에서 본 지 30분 안에 사장님 링크로 또 왔으면 링크로 온 손님이다
    if (count === 0 && dto.source === StoreVisitSource.LINK) {
      await this.prisma.storeVisit.updateMany({ where: visit, data: { source: dto.source } });
    }
  }

  private async isOwnPerson(
    consumerId: string | undefined,
    seller: PersonIdentity,
  ): Promise<boolean> {
    if (!consumerId) return false;
    if (this.teamConsumerIds.has(consumerId)) return true;
    const consumer = await this.prisma.consumer.findUnique({
      where: { id: consumerId },
      select: PERSON_SELECT,
    });
    return !!consumer && isSamePerson(consumer, seller);
  }

  /** 이 기기를 사장님 기기로 표시하고, 로그인하기 전에 이 기기로 센 것도 지운다 */
  private async markOwnDevice(storeId: string, visitorKey: string, now: Date): Promise<void> {
    const mark = { storeId, visitorKey, kind: StoreVisitKind.OWN_DEVICE, productId: "", slot: 0 };
    await this.prisma.$transaction([
      this.prisma.storeVisit.deleteMany({
        where: { storeId, visitorKey, kind: { not: StoreVisitKind.OWN_DEVICE } },
      }),
      this.prisma.storeVisit.upsert({
        where: { storeId_visitorKey_kind_productId_slot: mark },
        create: { ...mark, createdAt: now },
        // 표시는 마지막으로 본 날부터 190일 남는다
        update: { createdAt: now },
      }),
    ]);
  }
}
