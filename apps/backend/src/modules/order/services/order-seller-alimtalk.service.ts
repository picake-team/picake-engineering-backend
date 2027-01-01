import { Injectable, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import {
  NotificationAppSurface,
  Prisma,
} from "@apps/backend/infra/database/prisma/generated/client";
import { PrismaService } from "@apps/backend/infra/database/prisma.service";
import { LoggerUtil } from "@apps/backend/common/utils/logger.util";
import { SentryUtil } from "@apps/backend/common/utils/sentry.util";
import { isSeoulNight } from "@apps/backend/modules/chat/utils/chat-policy.util";
import {
  SELLER_ORDER_ALIMTALK_LIMITS,
  SELLER_ORDER_ALIMTALK_TEMPLATE_IDS,
} from "@apps/backend/modules/notification/constants/seller-order-alimtalk.constants";
import { formatSellerPickupDateTime } from "@apps/backend/modules/notification/utils/seller-order-notification-copy.util";
import { toAlimtalkDomainHost } from "@apps/backend/modules/notification/utils/user-order-alimtalk-link.util";
import { OrderStatus } from "@apps/backend/modules/order/constants/order.constants";
import { isAlimtalkRecipientPhone } from "@apps/backend/modules/solapi/services/consumer-order-alimtalk.service";
import { SolapiService } from "@apps/backend/modules/solapi/solapi.service";
import { SAMPLE_STORE_BUSINESS_NOS } from "@apps/backend/modules/store/constants/store.constants";

/** 1분마다 확인 */
const INTERVAL_MS = 60 * 1000;

type Kind = "REQUEST" | "DEPOSIT";

const ORDER_SELECT = {
  id: true,
  storeId: true,
  orderNumber: true,
  productName: true,
  totalQuantity: true,
  totalPrice: true,
  pickupDate: true,
  createdAt: true,
  updatedAt: true,
  store: { select: { name: true, sellerId: true, seller: { select: { phone: true } } } },
} as const satisfies Prisma.OrderSelect;

type OrderRow = Prisma.OrderGetPayload<{ select: typeof ORDER_SELECT }>;

/**
 * 사장님 주문 알림톡(기획 I-38): 사장님 차례인 예약(새 예약 신청, 손님이 누른 "입금 완료")을 카카오 알림톡으로 알린다.
 * 앱을 깔지 않은 사장님은 사장님 사이트를 열어 두지 않으면 새 예약을 알 길이 없었다(문의·견적만 알림톡이 감).
 * - 앱 알림을 받을 기기가 없으면 바로(1분 안에), 있으면 60분이 지나도 그대로일 때 한 번
 * - 그사이 사장님이 처리했으면 보내지 않는다. 밤 9시~아침 8시는 아침까지 미룬다(채팅 알림톡과 같음)
 * - 주문 알림을 끈 스토어, 예시 스토어·심사용 가게, 정지·탈퇴한 사장님에게는 보내지 않는다
 * - 카카오 검수가 끝나기 전에는 기다린다(시각을 적지 않음). 승인되면 그때 남아 있는 예약부터 저절로 보낸다
 * - 보내기 전에 보낸 시각을 먼저 적어(조건부 update) 두 번 보내지 않는다. 실패해도 다시 보내지 않는다
 */
@Injectable()
export class OrderSellerAlimtalkService implements OnModuleInit, OnModuleDestroy {
  private timer?: ReturnType<typeof setInterval>;
  private running = false;
  private sentDay = "";
  private sentCount = 0;
  /** 시험에서 바꿔 넣는다 */
  templateIds: { NEW_RESERVATION: string; DEPOSIT_REPORTED: string } =
    SELLER_ORDER_ALIMTALK_TEMPLATE_IDS;

  constructor(
    private readonly prisma: PrismaService,
    private readonly solapi: SolapiService,
    private readonly config: ConfigService,
  ) {}

  onModuleInit(): void {
    if (!this.enabled()) return;
    this.timer = setInterval(() => void this.runOnce(), INTERVAL_MS);
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private enabled(): boolean {
    return (
      this.solapi.isAlimtalkEnabled &&
      !!(this.templateIds.NEW_RESERVATION || this.templateIds.DEPOSIT_REPORTED)
    );
  }

  /** 한 번 돈다. 보낸 수를 돌려준다(시험용). 기다리지 않고 부르므로 오류는 안에서 잡는다 */
  async runOnce(now: Date = new Date()): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    try {
      if (!this.enabled() || isSeoulNight(now)) return 0;
      const domain = toAlimtalkDomainHost(this.config.get<string>("PUBLIC_SELLER_DOMAIN") ?? "");
      if (!domain) return 0;
      await this.syncDailyCount(now);
      let sent = 0;
      if (this.templateIds.NEW_RESERVATION) sent += await this.sendDue("REQUEST", domain, now);
      if (this.templateIds.DEPOSIT_REPORTED) sent += await this.sendDue("DEPOSIT", domain, now);
      return sent;
    } catch (e) {
      LoggerUtil.log(`[OrderSellerAlimtalk] 실패: ${e instanceof Error ? e.message : String(e)}`);
      SentryUtil.captureException(e, "warning", {
        module: "order",
        operation: "order-seller-alimtalk",
      });
      return 0;
    } finally {
      this.running = false;
    }
  }

  private templateId(kind: Kind): string {
    return kind === "REQUEST"
      ? this.templateIds.NEW_RESERVATION
      : this.templateIds.DEPOSIT_REPORTED;
  }

  private async sendDue(kind: Kind, domain: string, now: Date): Promise<number> {
    const rows = await this.candidates(kind, now);
    if (rows.length === 0) return 0;
    if (!(await this.solapi.isAlimtalkTemplateApproved(this.templateId(kind), now))) return 0;
    const sellerIds = [...new Set(rows.map((r) => r.store.sellerId))];
    const devices = await this.prisma.sellerFcmToken.groupBy({
      by: ["sellerId"],
      where: { sellerId: { in: sellerIds } },
    });
    const withPush = new Set(devices.map((d) => d.sellerId));
    const pushCutoff = now.getTime() - SELLER_ORDER_ALIMTALK_LIMITS.WAIT_MINUTES_WITH_PUSH * 60_000;
    let sent = 0;
    for (const row of rows) {
      const since = kind === "REQUEST" ? row.createdAt : row.updatedAt;
      if (withPush.has(row.store.sellerId) && since.getTime() > pushCutoff) continue;
      if (!isAlimtalkRecipientPhone(row.store.seller.phone)) continue;
      if (this.sentCount >= SELLER_ORDER_ALIMTALK_LIMITS.DAILY_CAP) break;
      if (!(await this.claim(kind, row, now))) continue;
      sent += await this.send(kind, row, domain);
    }
    return sent;
  }

  /** 아직 사장님 차례이고 알리지 않은 예약(오래된 것부터). 보내지 않을 가게는 여기서 빼 자리를 채우지 않게 한다 */
  private async candidates(kind: Kind, now: Date): Promise<OrderRow[]> {
    const oldest = new Date(
      now.getTime() - SELLER_ORDER_ALIMTALK_LIMITS.LOOKBACK_HOURS * 3600 * 1000,
    );
    const mine: Prisma.OrderWhereInput =
      kind === "REQUEST"
        ? {
            orderStatus: OrderStatus.RESERVATION_REQUESTED,
            sellerRequestAlimtalkAt: null,
            createdAt: { gte: oldest },
            // 픽업이 지난 신청은 받을 수 없다
            OR: [{ pickupDate: null }, { pickupDate: { gt: now } }],
          }
        : {
            orderStatus: OrderStatus.PAYMENT_COMPLETED,
            sellerDepositAlimtalkAt: null,
            // 입금 완료로 바뀐 시각 칸은 따로 없다. 이 상태인 동안 주문 줄을 바꾸는 일이 없어 마지막으로 바뀐 시각과 같다
            updatedAt: { gte: oldest },
          };
    return this.prisma.order.findMany({
      where: {
        ...mine,
        store: {
          businessNo: { notIn: SAMPLE_STORE_BUSINESS_NOS },
          seller: { isActive: true, withdrawnAt: null },
          notificationPreferences: {
            none: {
              appSurface: NotificationAppSurface.SELLER_WEB,
              orderNotificationsEnabled: false,
            },
          },
        },
      },
      select: ORDER_SELECT,
      orderBy: { createdAt: "asc" },
      take: SELLER_ORDER_ALIMTALK_LIMITS.BATCH,
    });
  }

  /**
   * 보내기 전에 보낸 시각을 먼저 적는다. 그사이 사장님이 처리했거나 주문이 바뀌었으면 false(다음 차례에 다시 본다).
   * updatedAt은 읽은 값 그대로 둔다 — 운영자 "사장님 미확인" 알림이 updatedAt을 손님이 예약을 바꾼 시각으로 본다.
   */
  private async claim(kind: Kind, row: OrderRow, now: Date): Promise<boolean> {
    const { count } = await this.prisma.order.updateMany({
      where:
        kind === "REQUEST"
          ? {
              id: row.id,
              updatedAt: row.updatedAt,
              orderStatus: OrderStatus.RESERVATION_REQUESTED,
              sellerRequestAlimtalkAt: null,
            }
          : {
              id: row.id,
              updatedAt: row.updatedAt,
              orderStatus: OrderStatus.PAYMENT_COMPLETED,
              sellerDepositAlimtalkAt: null,
            },
      data: {
        ...(kind === "REQUEST"
          ? { sellerRequestAlimtalkAt: now }
          : { sellerDepositAlimtalkAt: now }),
        updatedAt: row.updatedAt,
      },
    });
    if (count === 1) this.sentCount += 1;
    return count === 1;
  }

  private async send(kind: Kind, row: OrderRow, domain: string): Promise<number> {
    const product = row.productName ?? "주문 제작 케이크";
    try {
      await this.solapi.sendAlimtalk({
        to: row.store.seller.phone,
        templateId: this.templateId(kind),
        // 잠금 화면에 보일 수 있어 손님 이름·연락처는 넣지 않는다(앱 알림과 같음)
        variables: {
          "#{스토어명}": row.store.name,
          "#{주문번호}": row.orderNumber,
          "#{상품명}": row.totalQuantity > 1 ? `${product} ${row.totalQuantity}개` : product,
          "#{픽업일시}": row.pickupDate ? formatSellerPickupDateTime(row.pickupDate) : "미정",
          "#{결제금액}": `${row.totalPrice.toLocaleString("ko-KR")}원`,
          "#{도메인}": domain,
          "#{스토어ID}": row.storeId,
          "#{주문ID}": row.id,
        },
        disableSms: true,
        purpose: kind === "REQUEST" ? "새 예약 알림(사장님에게)" : "입금 알림(사장님에게)",
      });
      return 1;
    } catch (e) {
      LoggerUtil.log(
        `[OrderSellerAlimtalk] 보내기 실패 kind=${kind} order=${row.id}: ${e instanceof Error ? e.message : String(e)}`,
      );
      SentryUtil.captureException(e, "warning", {
        module: "order",
        operation: "order-seller-alimtalk-send",
        orderId: row.id,
      });
      return 0;
    }
  }

  /** 한국 날짜가 바뀌면(서버를 다시 켰을 때도) 오늘 보낸 수를 DB에서 센다 */
  private async syncDailyCount(now: Date): Promise<void> {
    const ymd = new Date(now.getTime() + 9 * 3600 * 1000).toISOString().slice(0, 10);
    if (this.sentDay === ymd) return;
    const dayStart = new Date(`${ymd}T00:00:00.000+09:00`);
    const [requests, deposits] = await Promise.all([
      this.prisma.order.count({ where: { sellerRequestAlimtalkAt: { gte: dayStart } } }),
      this.prisma.order.count({ where: { sellerDepositAlimtalkAt: { gte: dayStart } } }),
    ]);
    this.sentDay = ymd;
    this.sentCount = requests + deposits;
  }
}
