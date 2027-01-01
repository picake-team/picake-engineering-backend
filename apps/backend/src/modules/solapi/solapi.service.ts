import { Injectable, OnModuleInit } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { SolapiMessageService } from "solapi";
import { LoggerUtil } from "@apps/backend/common/utils/logger.util";
import { SentryUtil } from "@apps/backend/common/utils/sentry.util";
import { OpsAlertService } from "@apps/backend/modules/ops-alert/ops-alert.service";
import {
  SendAlimtalkParams,
  SendAlimtalkResult,
  SendSmsParams,
  SendSmsResult,
} from "@apps/backend/modules/solapi/types/solapi.types";
import { solapiGet } from "@apps/backend/modules/solapi/utils/solapi-get.util";

/** 솔라피 한 번 보내기를 기다리는 최대 시간 */
export const SOLAPI_SEND_TIMEOUT_MS = 15_000;
/** 아직 승인되지 않은 템플릿은 이만큼 지나야 다시 묻는다 */
export const SOLAPI_TEMPLATE_RECHECK_MS = 10 * 60 * 1000;

/**
 * SOLAPI 메시지 발송 래퍼 (SMS·카카오 알림톡 공통).
 *
 * - SMS·알림톡은 동일한 SOLAPI 클라이언트·발신번호를 공유하므로 한 곳에서 관리합니다.
 * - 환경변수 (`SOLAPI_API_KEY` / `SOLAPI_API_SECRET` / `SOLAPI_SENDER_PHONE` / `SOLAPI_PFID`)
 *   미설정 시 초기화되지 않으며, 발송 시 에러를 던집니다.
 * - 발신번호(`from`)·발신 프로필(`pfId`)은 SOLAPI 콘솔에 사전 등록·인증되어 있어야 합니다.
 * - 저수준 발송기로, 미설정·실패 시 예외를 던집니다. 발송 생략·실패 허용은 호출 측에서 결정합니다.
 */
@Injectable()
export class SolapiService implements OnModuleInit {
  private client: SolapiMessageService | null = null;
  private senderPhone: string | null = null;
  private pfId: string | null = null;
  /** 카카오 승인을 확인한 템플릿(다시 묻지 않음) */
  private readonly approvedTemplateIds = new Set<string>();
  /** 승인 전 템플릿을 마지막으로 물어본 시각 */
  private readonly templateAskedAt = new Map<string, number>();

  constructor(
    private readonly configService: ConfigService,
    private readonly opsAlertService: OpsAlertService,
  ) {}

  onModuleInit(): void {
    const apiKey = this.configService.get<string>("SOLAPI_API_KEY");
    const apiSecret = this.configService.get<string>("SOLAPI_API_SECRET");
    const senderPhone = this.configService.get<string>("SOLAPI_SENDER_PHONE");
    const pfId = this.configService.get<string>("SOLAPI_PFID");

    if (!apiKey || !apiSecret || !senderPhone) {
      LoggerUtil.log("[SolapiService] SOLAPI SMS 환경변수 미설정 — 발송 비활성화");
      SentryUtil.captureMessage(
        "[SolapiService] SOLAPI SMS 환경변수 미설정 — 발송 비활성화",
        "warning",
        {
          module: "solapi",
          operation: "init",
          status: "disabled",
        },
      );
      return;
    }

    try {
      this.client = new SolapiMessageService(apiKey, apiSecret);
      // 발신번호는 하이픈·공백을 제거한 숫자만 사용 (예: 010-1234-5678 → 01012345678)
      this.senderPhone = SolapiService.normalizePhone(senderPhone);
      this.pfId = pfId || null;
      if (!this.pfId) {
        LoggerUtil.log("[SolapiService] SOLAPI_PFID 미설정 — 알림톡만 비활성화 (SMS는 사용 가능)");
      }
      LoggerUtil.log("[SolapiService] SOLAPI 초기화 완료");
    } catch (e) {
      LoggerUtil.log(
        `[SolapiService] SOLAPI 초기화 실패: ${e instanceof Error ? e.message : String(e)}`,
      );
      SentryUtil.captureException(e, "error", {
        module: "solapi",
        operation: "init",
      });
    }
  }

  /** SMS 발송 가능 여부 (필수 환경변수 모두 설정됨) */
  get isSmsEnabled(): boolean {
    return this.client !== null && this.senderPhone !== null;
  }

  /** 알림톡 발송 가능 여부 (SMS 설정 + 발신 프로필 키) */
  get isAlimtalkEnabled(): boolean {
    return this.isSmsEnabled && this.pfId !== null;
  }

  /**
   * 카카오 검수를 통과한 템플릿인지 묻습니다. 새 템플릿은 ID를 먼저 배포해 두고, 승인되는 대로 저절로 보내기 시작하는 데 씁니다
   * (검수가 며칠 걸려 승인된 날 다시 배포해야 했다, 2027-01-02).
   *
   * - 승인을 확인하면 다시 묻지 않고, 승인 전이면 10분에 한 번만 묻습니다.
   * - 묻지 못하면 승인 전으로 봅니다(보내지 않음). 던지지 않습니다.
   */
  async isAlimtalkTemplateApproved(templateId: string, now: Date = new Date()): Promise<boolean> {
    if (this.approvedTemplateIds.has(templateId)) return true;
    const apiKey = this.configService.get<string>("SOLAPI_API_KEY");
    const apiSecret = this.configService.get<string>("SOLAPI_API_SECRET");
    if (!apiKey || !apiSecret) return false;
    const askedAt = this.templateAskedAt.get(templateId);
    if (askedAt !== undefined && now.getTime() - askedAt < SOLAPI_TEMPLATE_RECHECK_MS) return false;
    this.templateAskedAt.set(templateId, now.getTime());
    try {
      const { status } = await solapiGet<{ status?: string }>(
        `/kakao/v2/templates/${templateId}`,
        apiKey,
        apiSecret,
      );
      LoggerUtil.log(`[SolapiService] 템플릿 ${templateId} 상태: ${status}`);
      if (status !== "APPROVED") return false;
      this.approvedTemplateIds.add(templateId);
      return true;
    } catch (e) {
      LoggerUtil.log(
        `[SolapiService] 템플릿 ${templateId} 상태를 묻지 못함: ${e instanceof Error ? e.message : String(e)}`,
      );
      SentryUtil.captureException(e, "warning", { module: "solapi", operation: "template-status" });
      return false;
    }
  }

  /**
   * 단일 SMS를 발송합니다(지금은 휴대폰 인증번호만).
   * 보내기(접수)에 실패하면 운영자 디스코드 【PICAKE】운영에 알린다(10분에 한 번, 던지지 않음) — 문자가 막히면
   * 구글·애플 가입과 번호 바꾸기가 모두 막힌다. 예외는 그대로 다시 던진다.
   *
   * @throws Error SOLAPI 환경변수 미설정으로 발송할 수 없는 경우
   */
  async sendSms(params: SendSmsParams): Promise<SendSmsResult> {
    const client = this.client;
    const senderPhone = this.senderPhone;
    if (!client || !senderPhone) {
      throw new Error("[SolapiService] SOLAPI 환경변수가 설정되지 않아 SMS를 발송할 수 없습니다.");
    }

    try {
      const messageId = await this.sendMessage(client, {
        to: SolapiService.normalizePhone(params.to),
        from: senderPhone,
        text: params.text,
      });
      return { messageId };
    } catch (e) {
      this.opsAlertService.notifyVerificationSmsFailure(e);
      throw e;
    }
  }

  /**
   * 카카오 알림톡을 발송합니다.
   *
   * - `disableSms`가 false이고 `fallbackText`가 있으면, 알림톡 실패 시 SMS로 대체 발송됩니다.
   * - 보내기(접수)에 실패하면 운영자 디스코드 【PICAKE】운영에 알린다(같은 템플릿은 10분에 한 번, 던지지 않음).
   *   템플릿 변수·발신 프로필·잔액 문제는 모든 손님·사장님 알림톡을 같이 멈추게 해서다. 예외는 그대로 다시 던진다.
   *
   * @throws Error SOLAPI 환경변수 미설정으로 발송할 수 없는 경우
   */
  async sendAlimtalk(params: SendAlimtalkParams): Promise<SendAlimtalkResult> {
    const client = this.client;
    const senderPhone = this.senderPhone;
    const pfId = this.pfId;
    if (!client || !senderPhone || !pfId) {
      throw new Error("[SolapiService] SOLAPI_PFID가 설정되지 않아 알림톡을 발송할 수 없습니다.");
    }

    try {
      const messageId = await this.sendMessage(client, {
        to: SolapiService.normalizePhone(params.to),
        from: senderPhone,
        ...(params.fallbackText ? { text: params.fallbackText } : {}),
        kakaoOptions: {
          pfId,
          templateId: params.templateId,
          variables: params.variables,
          disableSms: params.disableSms ?? true,
        },
      });
      return { messageId };
    } catch (e) {
      this.opsAlertService.notifyAlimtalkFailure({
        purpose: params.purpose,
        templateId: params.templateId,
        error: e,
      });
      throw e;
    }
  }

  /**
   * solapi v6 `send` API로 단건 메시지를 발송하고 messageId를 반환합니다.
   * (v5 이하의 `sendOne`은 v6에서 제거됨)
   */
  private async sendMessage(
    client: SolapiMessageService,
    message: Parameters<SolapiMessageService["send"]>[0],
  ): Promise<string> {
    // SDK fetch에는 시간 제한이 없어(Node 기본 약 300초) 솔라피가 멈추면 문자 인증·알림톡 배치가 몇 분씩 붙잡혔다(12-23 검토).
    // 끊은 뒤에도 솔라피가 이미 받았으면 나갈 수 있다(그래서 실패로 알려도 손님이 받았을 수 있음)
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () =>
          reject(
            new Error(
              `[SolapiService] SOLAPI가 ${SOLAPI_SEND_TIMEOUT_MS / 1000}초 안에 답하지 않았습니다.`,
            ),
          ),
        SOLAPI_SEND_TIMEOUT_MS,
      );
    });
    let response: Awaited<ReturnType<SolapiMessageService["send"]>>;
    try {
      response = await Promise.race([client.send(message, { showMessageList: true }), timeout]);
    } finally {
      clearTimeout(timer);
    }
    const messageId = response.messageList?.[0]?.messageId;
    if (!messageId) {
      throw new Error("[SolapiService] SOLAPI 메시지 발송 응답에 messageId가 없습니다.");
    }
    return messageId;
  }

  /** 하이픈·공백·괄호를 제거해 숫자만 남깁니다. */
  private static normalizePhone(phone: string): string {
    return phone.replace(/[\s\-()]/g, "");
  }
}
