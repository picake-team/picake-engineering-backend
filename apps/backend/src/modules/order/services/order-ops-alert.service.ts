import { Injectable, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { PrismaService } from "@apps/backend/infra/database/prisma.service";
import { LoggerUtil } from "@apps/backend/common/utils/logger.util";
import { SentryUtil } from "@apps/backend/common/utils/sentry.util";
import { OpsAlertService } from "@apps/backend/modules/ops-alert/ops-alert.service";
import { OrderStatus } from "@apps/backend/modules/order/constants/order.constants";
import { REVIEW_STORE_BUSINESS_NO } from "@apps/backend/modules/store/constants/store.constants";
import type { OrderStatusTransitionPayload } from "@apps/backend/modules/order/types/order-lifecycle.types";
import {
  classifyOrderOpsTransition,
  isInScanWindow,
  ORDER_OPS_ALERT_SELECT,
  OPS_SCAN_BUCKET_MS,
  scanBoundaryAtOrBefore,
  toOrderOpsAlert,
  UNCONFIRMED_ALERT_MAX_DEFER_MS,
  UNCONFIRMED_ALERT_MIN_AGE_MS,
  UNCONFIRMED_ALERT_PICKUP_LEAD_MS,
  unconfirmedAlertAt,
} from "@apps/backend/modules/order/utils/order-ops-alert.util";

/** 오래 멈췄다 돌아와도 한꺼번에 쏟아지지 않게 거슬러 보는 최대 길이 */
const MAX_CATCH_UP_MS = 6 * 60 * 60 * 1000;
/** 한 칸에서 보내는 최대 수 — 디스코드 웹후크가 짧은 시간에 많이 보내면 막으므로, 넘치는 것은 알리지 않는다(지금은 하루 몇 건) */
const MAX_PER_SCAN = 20;

/**
 * 주문 운영자 알림(디스코드 【PICAKE】운영) — 예약 신청, 사장님 미확인(자동 취소 전), 자동 취소.
 * 지금 단계(첫 실제 가게)에서 첫 주문을 놓치지 않게 운영자가 바로 알고 사장님을 돕는다.
 *
 * - 예약 신청·자동 취소: 주문 상태 전환 훅(OrderLifecycleHookService)에서 바로. 전환이 실제로 한 번 일어났을 때만 훅이 불린다.
 * - 사장님 미확인: 5분 경계(서버 시계)마다 직전 5분 칸 (경계-5분, 경계]에 알림 시각이 든 예약신청만 알린다.
 *   알림 시각은 주문 줄의 값(신청 시각·픽업 시각)으로만 정해져(order-ops-alert.util) 칸끼리 겹치지 않으므로
 *   표시 칸(DB) 없이도 한 번만 간다. 서버를 다시 켜도 경계가 같아 다시 보내지 않는다.
 *   배포로 서버가 꺼진 몇 초가 5분 경계에 걸리면 그 칸은 아무도 보지 않아 빠질 수 있다(드묾).
 * - 심사용 가게(REVIEW-STORE)는 알리지 않는다. 운영자가 만든 확인용 가게는 가게 이름으로 알아본다.
 * - 알림이 실패해도 주문 흐름은 막지 않는다 — 던지지 않고, 부르는 쪽은 기다리지 않는다.
 * - 웹후크가 없으면(로컬·테스트) DB도 읽지 않는다.
 */
@Injectable()
export class OrderOpsAlertService implements OnModuleInit, OnModuleDestroy {
  private startTimer?: ReturnType<typeof setTimeout>;
  private scanTimer?: ReturnType<typeof setInterval>;
  /** 마지막으로 다 본 5분 경계(ms). 처음엔 없음 → 첫 칸은 바로 앞 5분 */
  private lastBoundary: number | null = null;
  private scanning = false;
  /** 같은 프로세스에서 같은 주문·같은 알림 시각을 두 번 보내지 않게(실패한 칸을 다시 볼 때) */
  private readonly sentUnconfirmed = new Map<string, number>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly opsAlertService: OpsAlertService,
  ) {}

  onModuleInit(): void {
    if (!this.opsAlertService.isEnabled) return;
    const now = Date.now();
    const next = scanBoundaryAtOrBefore(now) + OPS_SCAN_BUCKET_MS;
    this.startTimer = setTimeout(() => {
      void this.tick();
      this.scanTimer = setInterval(() => void this.tick(), OPS_SCAN_BUCKET_MS);
      this.scanTimer.unref?.();
    }, next - now);
    this.startTimer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.startTimer) clearTimeout(this.startTimer);
    if (this.scanTimer) clearInterval(this.scanTimer);
  }

  /** 상태 전환 훅에서 부른다. 기다리지 않는다 */
  handleTransition(payload: OrderStatusTransitionPayload): void {
    void this.dispatchTransition(payload);
  }

  private async dispatchTransition(payload: OrderStatusTransitionPayload): Promise<void> {
    try {
      if (!this.opsAlertService.isEnabled) return;
      const kind = classifyOrderOpsTransition(payload);
      if (!kind) return;
      const row = await this.prisma.order.findUnique({
        where: { id: payload.orderId },
        select: ORDER_OPS_ALERT_SELECT,
      });
      if (!row || row.store.businessNo === REVIEW_STORE_BUSINESS_NO) return;
      const order = toOrderOpsAlert(row);
      if (kind.type === "NEW") {
        await this.opsAlertService.notifyNewOrder(order);
      } else {
        await this.opsAlertService.notifyOrderAutoCanceled(order, kind.reason, new Date());
      }
    } catch (e) {
      LoggerUtil.log(
        `[OrderOpsAlert] 주문 알림 준비 실패 order=${payload.orderId}: ${e instanceof Error ? e.message : String(e)}`,
      );
      SentryUtil.captureException(e, "warning", {
        module: "order-ops-alert",
        operation: "transition",
      });
    }
  }

  /**
   * 5분 경계마다: 지난번 경계 뒤부터 이번 경계까지 알림 시각이 든 "사장님 미확인" 예약신청을 알린다.
   * 실패하면 경계를 넘기지 않아 다음 차례에 같은 구간을 다시 본다(이미 보낸 것은 sentUnconfirmed로 건너뜀).
   */
  async tick(nowMs: number = Date.now()): Promise<void> {
    if (this.scanning) return;
    const boundary = scanBoundaryAtOrBefore(nowMs);
    const from = Math.max(
      this.lastBoundary ?? boundary - OPS_SCAN_BUCKET_MS,
      boundary - MAX_CATCH_UP_MS,
    );
    if (boundary <= from) return;
    this.scanning = true;
    try {
      await this.scanUnconfirmed(new Date(from), new Date(boundary), new Date(nowMs));
      this.lastBoundary = boundary;
    } catch (e) {
      if (this.lastBoundary === null) this.lastBoundary = from;
      LoggerUtil.log(
        `[OrderOpsAlert] 사장님 미확인 확인 실패: ${e instanceof Error ? e.message : String(e)}`,
      );
      SentryUtil.captureException(e, "warning", {
        module: "order-ops-alert",
        operation: "scan-unconfirmed",
      });
    } finally {
      this.scanning = false;
    }
  }

  private async scanUnconfirmed(from: Date, to: Date, now: Date): Promise<void> {
    const fromMs = from.getTime();
    const toMs = to.getTime();
    // 알림 시각 = max(픽업-24시간, 신청+1시간)을 밤이면 최대 10시간 미룬 것 → 그 범위가 칸에 걸릴 수 있는 줄만 읽고, 정확한 판단은 아래에서
    const rows = await this.prisma.order.findMany({
      where: {
        orderStatus: OrderStatus.RESERVATION_REQUESTED,
        pickupDate: { gt: now, lte: new Date(toMs + UNCONFIRMED_ALERT_PICKUP_LEAD_MS) },
        createdAt: { lte: new Date(toMs - UNCONFIRMED_ALERT_MIN_AGE_MS) },
        OR: [
          {
            pickupDate: {
              gt: new Date(
                fromMs - UNCONFIRMED_ALERT_MAX_DEFER_MS + UNCONFIRMED_ALERT_PICKUP_LEAD_MS,
              ),
            },
          },
          {
            createdAt: {
              gt: new Date(fromMs - UNCONFIRMED_ALERT_MAX_DEFER_MS - UNCONFIRMED_ALERT_MIN_AGE_MS),
            },
          },
        ],
        store: { businessNo: { not: REVIEW_STORE_BUSINESS_NO } },
      },
      select: ORDER_OPS_ALERT_SELECT,
      orderBy: { pickupDate: "asc" },
      take: 500,
    });

    let sent = 0;
    for (const row of rows) {
      const at = unconfirmedAlertAt(row.createdAt, row.pickupDate);
      if (!at || !isInScanWindow(at, from, to)) continue;
      const key = `${row.id}:${at.getTime()}`;
      if (this.sentUnconfirmed.has(key)) continue;
      if (sent >= MAX_PER_SCAN) {
        LoggerUtil.log(
          `[OrderOpsAlert] 사장님 미확인이 한 칸에 ${MAX_PER_SCAN}건을 넘어 나머지는 알리지 않음`,
        );
        break;
      }
      await this.opsAlertService.notifyOrderUnconfirmed(toOrderOpsAlert(row), now);
      // 보낸 뒤에 적는다 — 중간에 실패해 이 구간을 다시 볼 때 보낸 것만 건너뛰고 나머지는 다시 보낸다
      this.sentUnconfirmed.set(key, at.getTime());
      sent += 1;
    }
    this.pruneSent(now.getTime());
  }

  /** 하루 넘게 지난 기록은 버린다(같은 칸을 다시 볼 일이 없음) */
  private pruneSent(nowMs: number): void {
    for (const [key, at] of this.sentUnconfirmed) {
      if (at < nowMs - 24 * 60 * 60 * 1000) this.sentUnconfirmed.delete(key);
    }
  }
}
