import { Injectable, OnModuleDestroy } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { LoggerUtil } from "@apps/backend/common/utils/logger.util";
import { SentryUtil } from "@apps/backend/common/utils/sentry.util";
import { isProduction } from "@apps/backend/common/utils/environment.util";
import {
  buildActAsOtpLockedMessage,
  buildActAsStartedMessage,
  type ActAsOtpLockedAlert,
  type ActAsStartedAlert,
  buildChatReportMessage,
  buildQuoteOpsMessage,
  type QuoteOpsAlert,
  buildNewSellerMessage,
  buildNewStoreEntryRequestMessage,
  buildNewStoreMessage,
  type ChatReportAlert,
  type NewSellerAlert,
  type NewStoreAlert,
  type NewStoreEntryRequestAlert,
  type OpsAlertContext,
  buildAlimtalkFailureMessage,
  buildNewOrderMessage,
  buildOrderAutoCanceledMessage,
  buildOrderUnconfirmedMessage,
  describeAlimtalkError,
  OpsAlertThrottle,
  type OrderAutoCancelReason,
  type OrderOpsAlert,
} from "@apps/backend/modules/ops-alert/ops-alert-message.util";

/** 같은 템플릿 알림톡 실패는 10분에 한 번만 알린다(나머지는 세었다가 창이 끝날 때 한 번) */
export const ALIMTALK_FAILURE_WINDOW_MS = 10 * 60 * 1000;

/**
 * 운영자 실시간 알림(기획 I-56, 디스코드 【PICAKE】운영, 웹후크 `DISCORD_WEBHOOK_URL_OPS`, 보내는 이름 "Picake 서버").
 * 알림이 실패해도 사장님·손님의 일(가입·등록·요청·주문)은 막지 않는다 — 이 서비스는 던지지 않는다.
 * 웹후크가 없으면(로컬·테스트) 보내지 않는다. staging은 이 웹후크가 【PICAKE】개발 채널이다([staging] 표시).
 * 주문 알림(예약 신청·사장님 미확인·자동 취소)은 OrderOpsAlertService가 재료를 모아 부르고, 알림톡 실패는 SolapiService가 부른다.
 */
@Injectable()
export class OpsAlertService implements OnModuleDestroy {
  private readonly alimtalkThrottle = new OpsAlertThrottle(ALIMTALK_FAILURE_WINDOW_MS);
  private readonly alimtalkLastFailure = new Map<string, { purpose: string; reason: string }>();
  private readonly alimtalkFlushTimers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(private readonly configService: ConfigService) {}

  onModuleDestroy(): void {
    for (const timer of this.alimtalkFlushTimers.values()) clearTimeout(timer);
    this.alimtalkFlushTimers.clear();
  }

  /** 웹후크가 있어 실제로 보낼 수 있는지(로컬·테스트는 false). 알림 재료를 DB에서 읽기 전에 본다 */
  get isEnabled(): boolean {
    return Boolean(this.configService.get<string>("DISCORD_WEBHOOK_URL_OPS"));
  }

  /** 손님이 예약을 신청함(주문 만들기·견적으로 예약) */
  notifyNewOrder(order: OrderOpsAlert): Promise<void> {
    return this.send("order-new", (ctx) => buildNewOrderMessage(order, ctx));
  }

  /** 사장님이 예약신청을 아직 확인하지 않음(픽업이 다가옴) */
  notifyOrderUnconfirmed(order: OrderOpsAlert, now: Date): Promise<void> {
    return this.send("order-unconfirmed", (ctx) => buildOrderUnconfirmedMessage(order, ctx, now));
  }

  /** 자동 취소(사장님 미확인·입금 마감·마감 뒤 입금 완료) */
  notifyOrderAutoCanceled(
    order: OrderOpsAlert,
    reason: OrderAutoCancelReason,
    at: Date,
  ): Promise<void> {
    return this.send(`order-auto-canceled-${reason}`, (ctx) =>
      buildOrderAutoCanceledMessage(order, reason, ctx, at),
    );
  }

  /**
   * 알림톡 보내기 실패(SolapiService가 부른다). 던지지 않고, 기다리지 않아도 된다.
   * 같은 템플릿은 10분에 한 번만 보내고, 그 사이 실패는 세었다가 창이 끝날 때 한 번 더 알린다.
   */
  notifyAlimtalkFailure(input: { purpose?: string; templateId: string; error: unknown }): void {
    try {
      if (!this.isEnabled) return;
      const key = input.templateId || "-";
      const purpose = input.purpose ?? "알림톡";
      const reason = describeAlimtalkError(input.error);
      this.alimtalkLastFailure.set(key, { purpose, reason });
      const now = Date.now();
      const suppressed = this.alimtalkThrottle.take(key, now);
      if (suppressed === null) {
        this.scheduleAlimtalkFlush(key);
        return;
      }
      void this.send("alimtalk-failure", (ctx) =>
        buildAlimtalkFailureMessage(
          { purpose, templateId: key, reason, suppressed, at: new Date(now) },
          ctx,
        ),
      );
    } catch (e) {
      LoggerUtil.log(
        `[OpsAlert] 알림톡 실패 알림 준비 실패: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  /** 참은 실패가 있으면 창이 끝날 때 "같은 실패 N번 더"로 한 번 알린다 */
  private scheduleAlimtalkFlush(key: string): void {
    if (this.alimtalkFlushTimers.has(key)) return;
    const endsAt = this.alimtalkThrottle.windowEndsAt(key);
    if (endsAt === null) return;
    const timer = setTimeout(
      () => {
        this.alimtalkFlushTimers.delete(key);
        const now = Date.now();
        const count = this.alimtalkThrottle.flush(key, now);
        const last = this.alimtalkLastFailure.get(key);
        if (count === 0 || !last) return;
        void this.send("alimtalk-failure", (ctx) =>
          buildAlimtalkFailureMessage(
            { ...last, templateId: key, suppressed: count, at: new Date(now) },
            ctx,
          ),
        );
      },
      Math.max(0, endsAt - Date.now()),
    );
    timer.unref?.();
    this.alimtalkFlushTimers.set(key, timer);
  }

  notifyNewSeller(seller: NewSellerAlert): Promise<void> {
    return this.send("new-seller", (ctx) => buildNewSellerMessage(seller, ctx));
  }

  notifyNewStore(store: NewStoreAlert): Promise<void> {
    return this.send("new-store", (ctx) => buildNewStoreMessage(store, ctx));
  }

  notifyNewStoreEntryRequest(req: NewStoreEntryRequestAlert): Promise<void> {
    return this.send("new-store-entry-request", (ctx) =>
      buildNewStoreEntryRequestMessage(req, ctx),
    );
  }

  notifyChatReport(report: ChatReportAlert): Promise<void> {
    return this.send("chat-report", (ctx) => buildChatReportMessage(report, ctx));
  }

  /** 운영자가 가게 대신 입력을 시작함(기획 I-41) */
  notifyActAsOtpLocked(alert: ActAsOtpLockedAlert): Promise<void> {
    return this.send("act-as-otp-locked", (ctx) => buildActAsOtpLockedMessage(alert, ctx));
  }

  notifyActAsStarted(alert: ActAsStartedAlert): Promise<void> {
    return this.send("act-as-started", (ctx) => buildActAsStartedMessage(alert, ctx));
  }

  notifyQuote(alert: QuoteOpsAlert): Promise<void> {
    return this.send(`quote-${alert.kind}`, (ctx) => buildQuoteOpsMessage(alert, ctx));
  }

  private async send(kind: string, build: (ctx: OpsAlertContext) => object): Promise<void> {
    const webhookUrl = this.configService.get<string>("DISCORD_WEBHOOK_URL_OPS");
    if (!webhookUrl) {
      LoggerUtil.log(`[OpsAlert] DISCORD_WEBHOOK_URL_OPS 미설정 — ${kind} 알림 생략`);
      return;
    }
    const nodeEnv = this.configService.get<string>("NODE_ENV");
    try {
      const message = build({
        adminDomain: this.configService.get<string>("PUBLIC_ADMIN_DOMAIN"),
        environmentLabel: isProduction(nodeEnv) ? null : (nodeEnv ?? "dev"),
      });
      const res = await fetch(webhookUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(message),
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) throw new Error(`Discord webhook HTTP ${res.status}`);
    } catch (e) {
      LoggerUtil.log(`[OpsAlert] ${kind} 알림 실패: ${e instanceof Error ? e.message : String(e)}`);
      SentryUtil.captureException(e, "warning", { module: "ops-alert", operation: kind });
    }
  }
}
