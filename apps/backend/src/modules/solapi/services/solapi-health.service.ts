import { createHmac, randomBytes } from "node:crypto";
import { Injectable, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { isProduction } from "@apps/backend/common/utils/environment.util";
import { kstClock } from "@apps/backend/common/utils/kst-clock.util";
import { LoggerUtil } from "@apps/backend/common/utils/logger.util";
import { SentryUtil } from "@apps/backend/common/utils/sentry.util";
import {
  buildSolapiHealthMessage,
  describeAlimtalkError,
  type SolapiHealthProblem,
} from "@apps/backend/modules/ops-alert/ops-alert-message.util";
import { OpsAlertService } from "@apps/backend/modules/ops-alert/ops-alert.service";

const SOLAPI_API = "https://api.solapi.com";
const REQUEST_TIMEOUT_MS = 10_000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** 보는 때: 매일 한국 시각 10시대(알림이 와도 바로 손댈 수 있는 낮) */
export const SOLAPI_HEALTH_HOUR_KST = 10;
/** 10분마다 때를 보고, 조회가 실패하면 다음 차례에 다시. 이만큼 이어서 실패하면 알린다 */
export const SOLAPI_HEALTH_TRIES = 3;
/** 잔액이 이보다 적으면 월요일마다 알린다(문자 150건 안팎이라 몇 달은 간다 — 날마다 알리지 않는다) */
export const SOLAPI_LOW_BALANCE_WON = 3_000;
/** 이보다 적으면 곧 멈추므로 날마다 */
export const SOLAPI_EMPTY_BALANCE_WON = 1_000;
/** 발신번호 만료를 알리는 날(며칠 전). 지난 뒤에는 날마다 */
export const SENDER_EXPIRY_ALERT_DAYS = [21, 14, 7, 3, 2, 1, 0];

interface SenderId {
  phoneNumber?: string;
  status?: string;
  expireAt?: string | null;
}

const digits = (phone: string | undefined) => (phone ?? "").replace(/\D/g, "");

/** 한국 날짜의 자정을 UTC 숫자로(날짜 셈·요일용) */
const kstDay = (d: Date) => Date.parse(`${kstClock(d).dateKey}T00:00:00Z`);

/** 발신번호가 며칠 뒤 끝나는지(한국 날짜로 센다. 오늘 끝나면 0, 지났으면 음수) */
export function daysUntilKst(target: Date, now: Date): number {
  return Math.round((kstDay(target) - kstDay(now)) / DAY_MS);
}

/**
 * 솔라피가 말없이 멈추는 세 가지를 하루 한 번 본다(12-23 검토).
 * - 30일 동안 안 쓴 API 키는 꺼진다(솔라피 2026-11-04). 이 조회가 "쓴 것"이라 한 달 조용해도 키가 살아 있다
 * - 발신번호 인증은 6개월이고 자동 연장이 없어졌다(솔라피 2026-10-23). 콘솔에서 사람이 연장해야 한다
 * - 잔액이 떨어지면 문자·알림톡이 모두 멈춘다
 * 키 하나를 staging과 같이 써서 상용만 알린다(staging은 기록만).
 */
@Injectable()
export class SolapiHealthService implements OnModuleInit, OnModuleDestroy {
  private timer?: ReturnType<typeof setInterval>;
  private readonly intervalMs = 10 * 60 * 1000;
  private doneDateKey: string | null = null;
  /** 그날 이어서 실패한 수(날이 바뀌면 0부터) */
  private failures = 0;
  private failuresDateKey: string | null = null;

  constructor(
    private readonly configService: ConfigService,
    private readonly opsAlertService: OpsAlertService,
  ) {}

  onModuleInit(): void {
    this.timer = setInterval(() => void this.runOnce(), this.intervalMs);
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** 볼 때면 한 번 보고, 문제가 있으면 운영에 알린다. 던지지 않는다. @returns 찾은 문제(볼 때가 아니면 null) */
  async runOnce(now: Date = new Date()): Promise<SolapiHealthProblem[] | null> {
    const { dateKey, hour } = kstClock(now);
    if (hour !== SOLAPI_HEALTH_HOUR_KST || this.doneDateKey === dateKey) return null;
    const apiKey = this.configService.get<string>("SOLAPI_API_KEY");
    const apiSecret = this.configService.get<string>("SOLAPI_API_SECRET");
    if (!apiKey || !apiSecret) return null;

    if (this.failuresDateKey !== dateKey) {
      this.failuresDateKey = dateKey;
      this.failures = 0;
    }
    let problems: SolapiHealthProblem[];
    try {
      problems = await this.look(apiKey, apiSecret, now);
      this.failures = 0;
    } catch (e) {
      this.failures += 1;
      LoggerUtil.log(
        `[SolapiHealth] 조회 실패 ${this.failures}번째: ${e instanceof Error ? e.message : String(e)}`,
      );
      // 잠깐 끊긴 것은 다음 차례에 다시 본다
      if (this.failures < SOLAPI_HEALTH_TRIES) return null;
      problems = [{ kind: "UNREACHABLE", reason: describeAlimtalkError(e) }];
    }
    if (problems.length && isProduction(this.configService.get<string>("NODE_ENV"))) {
      const sent = await this.opsAlertService.notifyWith("solapi-health", (ctx) =>
        buildSolapiHealthMessage({ problems, at: now }, ctx),
      );
      // 디스코드가 막혀 못 보냈으면 오늘 본 것으로 치지 않고 다음 차례(10분 뒤)에 다시 — 정해 둔 날에만 알리는 것이라 놓치면 한 주가 빈다
      if (!sent) return problems;
    }
    this.doneDateKey = dateKey;
    return problems;
  }

  private async look(apiKey: string, apiSecret: string, now: Date): Promise<SolapiHealthProblem[]> {
    const problems: SolapiHealthProblem[] = [];

    const cash = await this.get<{ balance?: number; point?: number }>(
      "/cash/v1/balance",
      apiKey,
      apiSecret,
    );
    if (typeof cash.balance !== "number") throw new Error("솔라피 잔액 응답에 balance가 없음");
    const won = cash.balance + Number(cash.point ?? 0);
    const isMonday = new Date(kstDay(now)).getUTCDay() === 1;
    if (won < SOLAPI_EMPTY_BALANCE_WON || (won < SOLAPI_LOW_BALANCE_WON && isMonday)) {
      problems.push({ kind: "LOW_BALANCE", won: Math.floor(won) });
    }

    const sender = digits(this.configService.get<string>("SOLAPI_SENDER_PHONE"));
    const { senderIds } = await this.get<{ senderIds?: SenderId[] | Record<string, SenderId> }>(
      "/senderid/v1/numbers",
      apiKey,
      apiSecret,
    );
    // 목록이 없는 응답(끊긴 본문 등)을 "번호가 없음"으로 알리지 않는다
    if (!senderIds || typeof senderIds !== "object") {
      throw new Error("솔라피 발신번호 응답에 senderIds가 없음");
    }
    const same = Object.values(senderIds).filter((s) => digits(s.phoneNumber) === sender);
    // 끝난 등록과 새 등록이 같이 오면 쓸 수 있는 쪽을 본다
    const mine = same.find((s) => s.status === "ACTIVE") ?? same[0];
    if (!mine) problems.push({ kind: "SENDER_MISSING" });
    else if (mine.status !== "ACTIVE") {
      problems.push({ kind: "SENDER_INACTIVE", status: mine.status ?? "알 수 없음" });
    }
    const expireAt = mine?.expireAt ? new Date(mine.expireAt) : null;
    const days = expireAt && !Number.isNaN(expireAt.getTime()) ? daysUntilKst(expireAt, now) : null;
    if (expireAt && days !== null && (days < 0 || SENDER_EXPIRY_ALERT_DAYS.includes(days))) {
      problems.push({ kind: "SENDER_EXPIRING", days, expireAt });
    }
    // 만료일 칸 이름이 바뀌면 조용히 만료를 놓치므로 남긴다
    if (mine && days === null) {
      SentryUtil.captureException(new Error("솔라피 발신번호 만료일을 읽지 못함"), "warning", {
        module: "solapi",
        operation: "health",
      });
    }
    LoggerUtil.log(
      `[SolapiHealth] 잔액 ${won < SOLAPI_LOW_BALANCE_WON ? "모자람" : "괜찮음"}, 발신번호 ${mine?.status ?? "없음"}, 만료까지 ${days ?? "?"}일`,
    );
    return problems;
  }

  private async get<T>(path: string, apiKey: string, apiSecret: string): Promise<T> {
    const date = new Date().toISOString();
    const salt = randomBytes(16).toString("hex");
    const signature = createHmac("sha256", apiSecret)
      .update(date + salt)
      .digest("hex");
    const res = await fetch(`${SOLAPI_API}${path}`, {
      headers: {
        Authorization: `HMAC-SHA256 apiKey=${apiKey}, date=${date}, salt=${salt}, signature=${signature}`,
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    const body = (await res.json().catch(() => ({}))) as T & {
      errorCode?: string;
      errorMessage?: string;
    };
    if (!res.ok) {
      throw Object.assign(new Error(`솔라피 ${path} HTTP ${res.status}`), {
        errorCode: body.errorCode ?? `HTTP ${res.status}`,
        errorMessage: body.errorMessage ?? "",
      });
    }
    return body;
  }
}
