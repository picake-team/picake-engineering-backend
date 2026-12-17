import { Injectable, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { PrismaService } from "@apps/backend/infra/database/prisma.service";
import { LoggerUtil } from "@apps/backend/common/utils/logger.util";
import { SentryUtil } from "@apps/backend/common/utils/sentry.util";
import { OpsAlertService } from "@apps/backend/modules/ops-alert/ops-alert.service";
import { OrderStatus } from "@apps/backend/modules/order/constants/order.constants";
import {
  SAMPLE_STORE_BUSINESS_NOS,
  isSampleStoreBusinessNo,
} from "@apps/backend/modules/store/constants/store.constants";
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
/** 한 차례에 보내는 최대 수. 넘치면 이번 경계를 넘기지 않아 다음 차례(5분 뒤)에 이어서 보낸다(이미 보낸 것은 건너뜀) */
const MAX_PER_SCAN = 20;
/** 한 차례에 여러 건을 보낼 때 사이 간격 — 디스코드 웹후크 제한(1분에 30건쯤)에 닿지 않게(20건이면 40초) */
export const UNCONFIRMED_SEND_GAP_MS = 2_000;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * 주문 운영자 알림(디스코드 【PICAKE】운영) — 예약 신청, 사장님 미확인(자동 취소 전), 자동 취소, 마감 뒤 입금 완료.
 * 지금 단계(첫 실제 가게)에서 첫 주문을 놓치지 않게 운영자가 바로 알고 사장님을 돕는다.
 *
 * - 예약 신청·자동 취소: 주문 상태 전환 훅(OrderLifecycleHookService)에서 바로. 전환이 실제로 한 번 일어났을 때만 훅이 불린다.
 * - 마감 뒤 입금 완료: 입금 마감으로 먼저 자동 취소된 주문에 손님이 "입금 완료"를 눌러 입금자명을 처음 남길 때(훅).
 * - 사장님 미확인: 5분 경계(서버 시계)마다 지난번 경계 뒤부터 이번 경계까지 알림 시각이 든 예약신청만 알린다.
 *   알림 시각은 주문 줄의 값(신청·마지막 수정·픽업 시각)으로만 정해져(order-ops-alert.util) 칸끼리 겹치지 않으므로
 *   표시 칸(DB) 없이도 한 번만 간다. 켤 때 바로 앞 경계까지는 이전 서버가 봤다고 두어 다시 보내지 않는다.
 *   배포로 서버가 꺼진 몇 초 사이에 5분 경계가 지나면 그 칸은 아무도 보지 않아 빠질 수 있다(드묾).
 *   보내지 못한 것(디스코드 실패·한 차례 상한)은 경계를 넘기지 않아 다음 차례에 다시 보낸다(최대 6시간 전까지).
 * - 심사용 가게(REVIEW-STORE)·예시 스토어(DEMO-STORE)는 알리지 않는다. 운영자가 만든 확인용 가게는 가게 이름으로 알아본다.
 * - 알림이 실패해도 주문 흐름은 막지 않는다 — 던지지 않고, 부르는 쪽은 기다리지 않는다.
 * - 웹후크가 없으면(로컬·테스트) DB도 읽지 않는다.
 */
@Injectable()
export class OrderOpsAlertService implements OnModuleInit, OnModuleDestroy {
  private timer?: ReturnType<typeof setTimeout>;
  private stopped = false;
  /** 마지막으로 다 본 5분 경계(ms). 켤 때 바로 앞 경계로 둔다(시험처럼 켜지 않고 부르면 첫 칸은 바로 앞 5분) */
  private lastBoundary: number | null = null;
  private scanning = false;
  /** 같은 프로세스에서 같은 주문·같은 알림 시각을 두 번 보내지 않게(못 보낸 것이 있어 같은 구간을 다시 볼 때) */
  private readonly sentUnconfirmed = new Map<string, number>();
  /** 한 차례에 여러 건을 보낼 때 사이 간격(시험에서 0) */
  sendGapMs = UNCONFIRMED_SEND_GAP_MS;

  constructor(
    private readonly prisma: PrismaService,
    private readonly opsAlertService: OpsAlertService,
  ) {}

  onModuleInit(): void {
    if (!this.opsAlertService.isEnabled) return;
    const now = Date.now();
    this.lastBoundary = scanBoundaryAtOrBefore(now);
    this.scheduleNext(now);
  }

  onModuleDestroy(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
  }

  /**
   * 다음 5분 경계에 깨어나 그 경계까지 본다. 타이머가 경계보다 조금 일찍 깨어도 정한 경계로 본다
   * (Date.now()로 경계를 다시 구하면 바로 앞 칸을 한 번 더 볼 수 있다).
   */
  private scheduleNext(nowMs: number): void {
    if (this.stopped) return;
    const next = scanBoundaryAtOrBefore(nowMs) + OPS_SCAN_BUCKET_MS;
    this.timer = setTimeout(() => {
      void this.tick(next).finally(() => this.scheduleNext(Math.max(Date.now(), next)));
    }, next - nowMs);
    this.timer.unref?.();
  }

  /** 상태 전환 훅에서 부른다. 기다리지 않는다 */
  handleTransition(payload: OrderStatusTransitionPayload): void {
    void this.dispatchTransition(payload);
  }

  /**
   * 손님이 입금 마감 뒤에 "입금 완료"를 눌러 취소된 주문에 입금자명을 처음 남긴 뒤(OrderUserActionService).
   * 입금 마감 자동 취소 알림은 취소될 때 따로 갔고, 이것은 실제로 입금했을 수 있어 더 급하다. 기다리지 않는다
   */
  handleLatePaymentClaim(orderId: string): void {
    void this.dispatchLatePaymentClaim(orderId);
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
      if (!row || isSampleStoreBusinessNo(row.store.businessNo)) return;
      const order = toOrderOpsAlert(row);
      if (kind.type === "NEW") {
        await this.opsAlertService.notifyNewOrder(order, unconfirmedAlertAt(row));
      } else {
        await this.opsAlertService.notifyOrderAutoCanceled(order, kind.reason, new Date());
      }
    } catch (e) {
      this.logFailure("transition", payload.orderId, e);
    }
  }

  private async dispatchLatePaymentClaim(orderId: string): Promise<void> {
    try {
      if (!this.opsAlertService.isEnabled) return;
      const row = await this.prisma.order.findUnique({
        where: { id: orderId },
        select: { ...ORDER_OPS_ALERT_SELECT, orderStatus: true, paymentPendingExpiredAt: true },
      });
      if (!row || isSampleStoreBusinessNo(row.store.businessNo)) return;
      // 입금 마감으로 자동 취소된 주문만 — 사장님·손님이 취소한 주문에 늦게 누른 것은 아니다
      if (row.orderStatus !== OrderStatus.CANCEL_COMPLETED || !row.paymentPendingExpiredAt) return;
      await this.opsAlertService.notifyOrderAutoCanceled(
        toOrderOpsAlert(row),
        "PAYMENT_CLAIMED_LATE",
        new Date(),
      );
    } catch (e) {
      this.logFailure("late-payment-claim", orderId, e);
    }
  }

  private logFailure(operation: string, orderId: string, e: unknown): void {
    LoggerUtil.log(
      `[OrderOpsAlert] 주문 알림 준비 실패 order=${orderId}: ${e instanceof Error ? e.message : String(e)}`,
    );
    SentryUtil.captureException(e, "warning", { module: "order-ops-alert", operation });
  }

  /**
   * 5분 경계마다: 지난번 경계 뒤부터 이번 경계까지 알림 시각이 든 "사장님 미확인" 예약신청을 알린다.
   * 다 보냈을 때만 경계를 넘긴다 — 읽기·보내기에 실패했거나 한 차례 상한으로 남은 것이 있으면
   * 다음 차례에 같은 구간을 다시 본다(이미 보낸 것은 sentUnconfirmed로 건너뜀).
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
    let done = false;
    try {
      done = await this.scanUnconfirmed(new Date(from), new Date(boundary), new Date(nowMs));
    } catch (e) {
      LoggerUtil.log(
        `[OrderOpsAlert] 사장님 미확인 확인 실패: ${e instanceof Error ? e.message : String(e)}`,
      );
      SentryUtil.captureException(e, "warning", {
        module: "order-ops-alert",
        operation: "scan-unconfirmed",
      });
    } finally {
      this.lastBoundary = done ? boundary : from;
      this.scanning = false;
    }
  }

  /** 알릴 것을 다 보냈으면 true, 보내지 못했거나 상한으로 남은 것이 있으면 false(다음 차례에 다시) */
  private async scanUnconfirmed(from: Date, to: Date, now: Date): Promise<boolean> {
    const toMs = to.getTime();
    // 알림 시각 = 기준 시각(픽업-24시간 / 신청+1시간 / 그 뒤 바뀌었으면 바꾼 때+1시간)을 밤이면 최대 10시간 미룬 것
    // → 기준 시각이 이 시각 뒤일 수 있는 줄만 읽고, 정확한 판단은 아래 unconfirmedAlertAt에서
    const earliestBase = from.getTime() - UNCONFIRMED_ALERT_MAX_DEFER_MS;
    const rows = await this.prisma.order.findMany({
      where: {
        orderStatus: OrderStatus.RESERVATION_REQUESTED,
        pickupDate: { gt: now, lte: new Date(toMs + UNCONFIRMED_ALERT_PICKUP_LEAD_MS) },
        createdAt: { lte: new Date(toMs - UNCONFIRMED_ALERT_MIN_AGE_MS) },
        OR: [
          { pickupDate: { gt: new Date(earliestBase + UNCONFIRMED_ALERT_PICKUP_LEAD_MS) } },
          { createdAt: { gt: new Date(earliestBase - UNCONFIRMED_ALERT_MIN_AGE_MS) } },
          { updatedAt: { gt: new Date(earliestBase - UNCONFIRMED_ALERT_MIN_AGE_MS) } },
        ],
        store: { businessNo: { notIn: SAMPLE_STORE_BUSINESS_NOS } },
      },
      select: ORDER_OPS_ALERT_SELECT,
      orderBy: { pickupDate: "asc" },
      take: 500,
    });

    let attempted = 0;
    let done = true;
    for (const row of rows) {
      const at = unconfirmedAlertAt(row);
      if (!at || !isInScanWindow(at, from, to)) continue;
      const key = `${row.id}:${at.getTime()}`;
      if (this.sentUnconfirmed.has(key)) continue;
      if (attempted >= MAX_PER_SCAN) {
        LoggerUtil.log(
          `[OrderOpsAlert] 사장님 미확인이 한 차례 ${MAX_PER_SCAN}건을 넘어 나머지는 다음 차례에 보냄`,
        );
        done = false;
        break;
      }
      if (attempted > 0 && this.sendGapMs > 0) await sleep(this.sendGapMs);
      attempted += 1;
      const sent = await this.opsAlertService.notifyOrderUnconfirmed(toOrderOpsAlert(row), now);
      if (!sent) {
        // 디스코드 실패(OpsAlertService가 한 번 더 보내 보고 기록함) — 다음 차례에 다시
        done = false;
        continue;
      }
      // 보낸 뒤에 적는다 — 같은 구간을 다시 볼 때 보낸 것만 건너뛰고 못 보낸 것은 다시 보낸다
      this.sentUnconfirmed.set(key, at.getTime());
    }
    this.pruneSent(now.getTime());
    return done;
  }

  /** 하루 넘게 지난 기록은 버린다(같은 칸을 다시 볼 일이 없음 — 다시 보는 것은 최대 6시간 전까지) */
  private pruneSent(nowMs: number): void {
    for (const [key, at] of this.sentUnconfirmed) {
      if (at < nowMs - 24 * 60 * 60 * 1000) this.sentUnconfirmed.delete(key);
    }
  }
}
