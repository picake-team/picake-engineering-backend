import { Injectable, OnModuleDestroy } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { LoggerUtil } from "@apps/backend/common/utils/logger.util";
import { SentryUtil } from "@apps/backend/common/utils/sentry.util";
import { isProduction } from "@apps/backend/common/utils/environment.util";
import {
  buildActAsOtpLockedMessage,
  buildActAsStartedMessage,
  buildAiRefusedMessage,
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
  buildPhoneVerificationBudgetMessage,
  buildPushFailureMessage,
  type PhoneVerificationBudgetAlert,
  buildAdminLoginOtpLockedMessage,
  buildVerificationSmsFailureMessage,
  type AdminLoginOtpLockedAlert,
} from "@apps/backend/modules/ops-alert/ops-alert-message.util";

/** 같은 템플릿 알림톡 실패(인증번호 문자 실패도)는 10분에 한 번만 알린다(나머지는 세었다가 창이 끝날 때 한 번) */
export const ALIMTALK_FAILURE_WINDOW_MS = 10 * 60 * 1000;
/** 인증번호 문자 실패를 세는 열쇠(알림톡 템플릿 ID와 겹치지 않는 값) */
const VERIFICATION_SMS_KEY = "sms:verification";
/** 앱 알림 실패를 세는 열쇠 */
const PUSH_KEY = "push";

/** 인증번호 문자 한도 알림은 막는 동안 한 시간에 한 번 */
const PHONE_BUDGET_ALERT_INTERVAL_MS = 60 * 60 * 1000;

/** 디스코드에 보내는 횟수(처음 + 한 번 더) */
const SEND_ATTEMPTS = 2;
/** 다시 보내기 전 기다림 */
export const OPS_ALERT_RETRY_DELAY_MS = 2_000;
/** 디스코드가 이보다 오래 기다리라고 하면(429) 다시 보내지 않는다 — 알림 하나를 오래 붙잡지 않게(사장님 미확인은 다음 차례에 다시) */
const MAX_RETRY_WAIT_MS = 10_000;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** 429 응답의 다시 보낼 때까지(ms): 본문 retry_after(초, 소수) → 머리 Retry-After(초). 모르면 null */
async function discordRetryAfterMs(res: Response): Promise<number | null> {
  try {
    const data = (await res.json()) as { retry_after?: unknown };
    if (typeof data.retry_after === "number" && Number.isFinite(data.retry_after)) {
      return Math.max(0, Math.ceil(data.retry_after * 1000));
    }
  } catch {
    // 본문이 JSON이 아님 → 머리로
  }
  const header = res.headers?.get("retry-after");
  const seconds = header ? Number(header) : Number.NaN;
  return Number.isFinite(seconds) && seconds >= 0 ? Math.ceil(seconds * 1000) : null;
}

/**
 * 운영자 실시간 알림(기획 I-56, 디스코드 【PICAKE】운영, 웹후크 `DISCORD_WEBHOOK_URL_OPS`, 보내는 이름 "Picake 서버").
 * 알림이 실패해도 사장님·손님의 일(가입·등록·요청·주문)은 막지 않는다 — 이 서비스는 던지지 않는다.
 * 웹후크가 없으면(로컬·테스트) 보내지 않는다. staging은 이 웹후크가 【PICAKE】개발 채널이다([staging] 표시).
 * 주문 알림(예약 신청·사장님 미확인·자동 취소)은 OrderOpsAlertService가 재료를 모아 부르고, 알림톡·인증번호 문자 실패는 SolapiService, 앱 알림 실패는 FcmService가 부른다.
 */
@Injectable()
export class OpsAlertService implements OnModuleDestroy {
  private readonly alimtalkThrottle = new OpsAlertThrottle(ALIMTALK_FAILURE_WINDOW_MS);
  private readonly alimtalkLastFailure = new Map<string, { purpose: string; reason: string }>();
  private readonly alimtalkFlushTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private phoneBudgetAlertedAt: number | null = null;
  /** 다시 보내기 전 기다림(시험에서 줄임) */
  retryDelayMs = OPS_ALERT_RETRY_DELAY_MS;

  constructor(private readonly configService: ConfigService) {}

  onModuleDestroy(): void {
    for (const timer of this.alimtalkFlushTimers.values()) clearTimeout(timer);
    this.alimtalkFlushTimers.clear();
  }

  /** 웹후크가 있어 실제로 보낼 수 있는지(로컬·테스트는 false). 알림 재료를 DB에서 읽기 전에 본다 */
  get isEnabled(): boolean {
    return Boolean(this.configService.get<string>("DISCORD_WEBHOOK_URL_OPS"));
  }

  /**
   * 손님이 예약을 신청함(주문 만들기·견적으로 예약).
   * followUpAt: 사장님이 그때까지 확인하지 않으면 다시 알리는 시각(없으면 픽업 1시간 안이라 다시 알리지 못함)
   */
  notifyNewOrder(order: OrderOpsAlert, followUpAt: Date | null): Promise<boolean> {
    return this.send("order-new", (ctx) => buildNewOrderMessage(order, ctx, followUpAt));
  }

  /** 사장님이 예약신청을 아직 확인하지 않음(픽업이 다가옴) */
  notifyOrderUnconfirmed(order: OrderOpsAlert, now: Date): Promise<boolean> {
    return this.send("order-unconfirmed", (ctx) => buildOrderUnconfirmedMessage(order, ctx, now));
  }

  /** 자동 취소(사장님 미확인·입금 마감·마감 뒤 입금 완료) */
  notifyOrderAutoCanceled(
    order: OrderOpsAlert,
    reason: OrderAutoCancelReason,
    at: Date,
  ): Promise<boolean> {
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
      this.reportSendFailure(input.templateId || "-", input.purpose ?? "알림톡", input.error);
    } catch (e) {
      LoggerUtil.log(
        `[OpsAlert] 알림톡 실패 알림 준비 실패: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  /**
   * 인증번호 문자 보내기 실패(SolapiService가 부른다). 그 전에는 Sentry에만 남아, 문자가 막혀 가입이 안 되는 것을
   * 운영자가 알 길이 없었다(12-23 검토). 알림톡과 같은 규칙으로 10분에 한 번
   */
  notifyVerificationSmsFailure(error: unknown): void {
    try {
      if (!this.isEnabled) return;
      this.reportSendFailure(VERIFICATION_SMS_KEY, "인증번호 문자", error);
    } catch (e) {
      LoggerUtil.log(
        `[OpsAlert] 인증번호 문자 실패 알림 준비 실패: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  /** 앱 알림 보내기 실패(FcmService가 부른다). 앱을 지운 휴대폰은 오지 않는다. 알림톡과 같은 규칙으로 10분에 한 번 */
  notifyPushFailure(error: unknown): void {
    try {
      if (!this.isEnabled) return;
      this.reportSendFailure(PUSH_KEY, "앱 알림", error);
    } catch (e) {
      LoggerUtil.log(
        `[OpsAlert] 앱 알림 실패 알림 준비 실패: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  private reportSendFailure(key: string, purpose: string, error: unknown): void {
    this.alimtalkLastFailure.set(key, { purpose, reason: describeAlimtalkError(error) });
    const now = Date.now();
    const suppressed = this.alimtalkThrottle.take(key, now);
    if (suppressed === null) {
      this.scheduleAlimtalkFlush(key);
      return;
    }
    this.sendFailure(key, suppressed, now);
  }

  private sendFailure(key: string, suppressed: number, now: number): void {
    const last = this.alimtalkLastFailure.get(key);
    if (!last) return;
    const at = new Date(now);
    if (key === VERIFICATION_SMS_KEY) {
      void this.send("verification-sms-failure", (ctx) =>
        buildVerificationSmsFailureMessage({ reason: last.reason, suppressed, at }, ctx),
      );
      return;
    }
    if (key === PUSH_KEY) {
      void this.send("push-failure", (ctx) =>
        buildPushFailureMessage({ reason: last.reason, suppressed, at }, ctx),
      );
      return;
    }
    void this.send("alimtalk-failure", (ctx) =>
      buildAlimtalkFailureMessage({ ...last, templateId: key, suppressed, at }, ctx),
    );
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
        if (count > 0) this.sendFailure(key, count, now);
      },
      Math.max(0, endsAt - Date.now()),
    );
    timer.unref?.();
    this.alimtalkFlushTimers.set(key, timer);
  }

  notifyNewSeller(seller: NewSellerAlert): Promise<boolean> {
    return this.send("new-seller", (ctx) => buildNewSellerMessage(seller, ctx));
  }

  notifyNewStore(store: NewStoreAlert): Promise<boolean> {
    return this.send("new-store", (ctx) => buildNewStoreMessage(store, ctx));
  }

  notifyNewStoreEntryRequest(req: NewStoreEntryRequestAlert): Promise<boolean> {
    return this.send("new-store-entry-request", (ctx) =>
      buildNewStoreEntryRequestMessage(req, ctx),
    );
  }

  notifyChatReport(report: ChatReportAlert): Promise<boolean> {
    return this.send("chat-report", (ctx) => buildChatReportMessage(report, ctx));
  }

  /** 운영자가 가게 대신 입력을 시작함(기획 I-41) */
  notifyActAsOtpLocked(alert: ActAsOtpLockedAlert): Promise<boolean> {
    return this.send("act-as-otp-locked", (ctx) => buildActAsOtpLockedMessage(alert, ctx));
  }

  /** 관리자 로그인 OTP를 여러 번 틀려 막음(12-22 검토) */
  notifyAdminLoginOtpLocked(alert: AdminLoginOtpLockedAlert): Promise<boolean> {
    return this.send("admin-login-otp-locked", (ctx) =>
      buildAdminLoginOtpLockedMessage(alert, ctx),
    );
  }

  notifyActAsStarted(alert: ActAsStartedAlert): Promise<boolean> {
    return this.send("act-as-started", (ctx) => buildActAsStartedMessage(alert, ctx));
  }

  /** 인증번호 문자 서버 한도에 닿음. 막는 동안 요청마다 부르므로 한 시간에 한 번만 보낸다(던지지 않음) */
  notifyPhoneVerificationBudget(alert: PhoneVerificationBudgetAlert): void {
    const now = alert.at.getTime();
    if (
      this.phoneBudgetAlertedAt !== null &&
      now - this.phoneBudgetAlertedAt < PHONE_BUDGET_ALERT_INTERVAL_MS
    ) {
      return;
    }
    this.phoneBudgetAlertedAt = now;
    void this.send("phone-verification-budget", (ctx) =>
      buildPhoneVerificationBudgetMessage(alert, ctx),
    );
  }

  /** 글을 만드는 곳이 다른 모듈에 있는 알림(새 견적 요청)도 같은 방법으로 — 잠깐 막히면 한 번 더 보낸다 */
  notifyWith(kind: string, build: (ctx: OpsAlertContext) => object): Promise<boolean> {
    return this.send(kind, build);
  }

  /** 모르는 AI 앱의 계정 연결 요청을 막음(기획 I-110). 몇 번 알릴지는 부르는 쪽이 정한다 */
  notifyAiRefused(host: string): Promise<boolean> {
    return this.send("ai-refused", (ctx) => buildAiRefusedMessage(host, new Date(), ctx));
  }

  notifyQuote(alert: QuoteOpsAlert): Promise<boolean> {
    return this.send(`quote-${alert.kind}`, (ctx) => buildQuoteOpsMessage(alert, ctx));
  }

  /**
   * 보냈으면 true, 웹후크가 없거나 끝내 못 보냈으면 false(던지지 않는다).
   * 디스코드가 잠깐 막거나(429, 알려 준 시간만큼 기다림)·디스코드 쪽 오류(5xx)·연결 실패면 한 번 더 보낸다.
   * 그 밖의 4xx는 다시 보내도 같아 바로 실패로 둔다. 다시 볼 일(사장님 미확인)은 부르는 쪽이 false를 보고 다음 차례에 다시 보낸다
   */
  private async send(kind: string, build: (ctx: OpsAlertContext) => object): Promise<boolean> {
    const webhookUrl = this.configService.get<string>("DISCORD_WEBHOOK_URL_OPS");
    if (!webhookUrl) {
      LoggerUtil.log(`[OpsAlert] DISCORD_WEBHOOK_URL_OPS 미설정 — ${kind} 알림 생략`);
      return false;
    }
    const nodeEnv = this.configService.get<string>("NODE_ENV");
    let lastError: unknown;
    try {
      const body = JSON.stringify(
        build({
          adminDomain: this.configService.get<string>("PUBLIC_ADMIN_DOMAIN"),
          environmentLabel: isProduction(nodeEnv) ? null : (nodeEnv ?? "dev"),
        }),
      );
      for (let attempt = 1; attempt <= SEND_ATTEMPTS; attempt += 1) {
        let waitMs = this.retryDelayMs;
        try {
          const res = await fetch(webhookUrl, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body,
            signal: AbortSignal.timeout(5000),
          });
          if (res.ok) return true;
          lastError = new Error(`Discord webhook HTTP ${res.status}`);
          if (res.status !== 429 && res.status < 500) break;
          if (res.status === 429) waitMs = (await discordRetryAfterMs(res)) ?? waitMs;
        } catch (e) {
          lastError = e; // 연결 실패·5초 시간 초과
        }
        if (attempt === SEND_ATTEMPTS || waitMs > MAX_RETRY_WAIT_MS) break;
        await sleep(waitMs);
      }
    } catch (e) {
      lastError = e; // 메시지 만들기 실패
    }
    LoggerUtil.log(
      `[OpsAlert] ${kind} 알림 실패: ${lastError instanceof Error ? lastError.message : String(lastError)}`,
    );
    // 웹후크가 지워지면 5분 작업이 같은 실패를 되풀이하므로 종류마다 한 시간에 한 번만 남긴다
    SentryUtil.captureExceptionThrottled(
      `ops-alert:${kind}`,
      60 * 60 * 1000,
      lastError,
      "warning",
      { module: "ops-alert", operation: kind },
    );
    return false;
  }
}
