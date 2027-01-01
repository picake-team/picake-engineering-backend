import { afterEach, describe, expect, it, vi } from "vitest";
import type { ConfigService } from "@nestjs/config";
import type { OpsAlertService } from "@apps/backend/modules/ops-alert/ops-alert.service";
import {
  SOLAPI_SEND_TIMEOUT_MS,
  SOLAPI_TEMPLATE_RECHECK_MS,
  SolapiService,
} from "@apps/backend/modules/solapi/solapi.service";

/** SDK 클라이언트 대신 send만 흉내 낸다(실제 솔라피로 보내지 않음) */
function setup(send: ReturnType<typeof vi.fn>, configured = true) {
  const config = { get: () => undefined } as unknown as ConfigService;
  const ops = { notifyAlimtalkFailure: vi.fn(), notifyVerificationSmsFailure: vi.fn() };
  const service = new SolapiService(config, ops as unknown as OpsAlertService);
  if (configured) {
    Object.assign(service as unknown as Record<string, unknown>, {
      client: { send },
      senderPhone: "0212345678",
      pfId: "PF_TEST",
    });
  }
  return { service, ops };
}

const params = {
  to: "010-1234-5678",
  templateId: "KA01TP_ORDER",
  variables: { "#{고객명}": "고객" },
  purpose: "주문 알림(손님)",
};

describe("SolapiService.sendAlimtalk — 보내기 실패를 운영자에게 알림", () => {
  it("솔라피가 거절하면 템플릿·무슨 알림톡·오류를 넘기고, 오류는 그대로 다시 던진다", async () => {
    const error = Object.assign(new Error("rejected"), { errorCode: "3104" });
    const { service, ops } = setup(vi.fn().mockRejectedValue(error));
    await expect(service.sendAlimtalk(params)).rejects.toBe(error);
    expect(ops.notifyAlimtalkFailure).toHaveBeenCalledWith({
      purpose: "주문 알림(손님)",
      templateId: "KA01TP_ORDER",
      error,
    });
  });

  it("응답에 메시지 ID가 없어도 실패로 알린다", async () => {
    const { service, ops } = setup(vi.fn().mockResolvedValue({ messageList: [] }));
    await expect(service.sendAlimtalk(params)).rejects.toThrow(/messageId/);
    expect(ops.notifyAlimtalkFailure).toHaveBeenCalledTimes(1);
  });

  it("보내지면 알리지 않고, 번호는 숫자만 보낸다", async () => {
    const send = vi.fn().mockResolvedValue({ messageList: [{ messageId: "M1" }] });
    const { service, ops } = setup(send);
    await expect(service.sendAlimtalk(params)).resolves.toEqual({ messageId: "M1" });
    expect(send.mock.calls[0][0]).toMatchObject({ to: "01012345678" });
    expect(send.mock.calls[0][0]).not.toHaveProperty("purpose");
    expect(ops.notifyAlimtalkFailure).not.toHaveBeenCalled();
  });

  it("솔라피가 답하지 않으면 15초에 끊고 실패로 알린다(SDK에는 시간 제한이 없어 몇 분씩 붙잡혔다, 12-23)", async () => {
    vi.useFakeTimers();
    try {
      const { service, ops } = setup(vi.fn().mockReturnValue(new Promise(() => undefined)));
      const sending = service.sendAlimtalk(params);
      const assertion = expect(sending).rejects.toThrow(/15초 안에 답하지 않았습니다/);
      await vi.advanceTimersByTimeAsync(SOLAPI_SEND_TIMEOUT_MS);
      await assertion;
      expect(ops.notifyAlimtalkFailure).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("설정이 없어 보내지 못하는 것(로컬·테스트)은 알리지 않는다", async () => {
    const { service, ops } = setup(vi.fn(), false);
    await expect(service.sendAlimtalk(params)).rejects.toThrow(/SOLAPI_PFID/);
    expect(ops.notifyAlimtalkFailure).not.toHaveBeenCalled();
  });
});

describe("SolapiService.sendSms — 인증번호 문자 실패도 운영자에게 알림(12-23)", () => {
  const sms = { to: "010-1234-5678", text: "[Picake] 인증번호 123456" };

  it("솔라피가 거절하면 오류를 넘기고 그대로 다시 던진다", async () => {
    const error = Object.assign(new Error("rejected"), { errorCode: "NotEnoughBalance" });
    const { service, ops } = setup(vi.fn().mockRejectedValue(error));
    await expect(service.sendSms(sms)).rejects.toBe(error);
    expect(ops.notifyVerificationSmsFailure).toHaveBeenCalledWith(error);
    expect(ops.notifyAlimtalkFailure).not.toHaveBeenCalled();
  });

  it("보내지거나 설정이 없으면(로컬·테스트) 알리지 않는다", async () => {
    const sent = setup(vi.fn().mockResolvedValue({ messageList: [{ messageId: "M1" }] }));
    await expect(sent.service.sendSms(sms)).resolves.toEqual({ messageId: "M1" });
    const off = setup(vi.fn(), false);
    await expect(off.service.sendSms(sms)).rejects.toThrow(/환경변수/);
    expect(sent.ops.notifyVerificationSmsFailure).not.toHaveBeenCalled();
    expect(off.ops.notifyVerificationSmsFailure).not.toHaveBeenCalled();
  });
});

describe("SolapiService.isAlimtalkTemplateApproved — 승인되는 대로 저절로 켜지는 템플릿(2027-01-02)", () => {
  const AT = new Date("2027-01-04T03:00:00.000Z");
  const later = (ms: number) => new Date(AT.getTime() + ms);
  afterEach(() => vi.unstubAllGlobals());

  /** 솔라피 응답을 흉내 낸다. 다른 칸은 무엇이 오든 상관없어야 한다(SDK는 칸 하나만 달라도 실패) */
  function setupTemplate(answer: (id: string) => { status: number; body: object }, hasKey = true) {
    const config = { get: () => (hasKey ? "test" : undefined) } as unknown as ConfigService;
    const service = new SolapiService(config, {} as OpsAlertService);
    const ask = vi.fn(async (url: string) => {
      const { status, body } = answer(url.split("/").pop() ?? "");
      return new Response(JSON.stringify(body), { status });
    });
    vi.stubGlobal("fetch", ask);
    return { service, ask };
  }

  it("승인 전이면 false, 10분이 지나야 다시 묻고 승인되면 더 묻지 않는다", async () => {
    let status = "INSPECTING";
    const { service, ask } = setupTemplate(() => ({
      status: 200,
      body: { status, buttons: null },
    }));
    expect(await service.isAlimtalkTemplateApproved("T1", AT)).toBe(false);
    expect(ask.mock.calls[0][0]).toBe("https://api.solapi.com/kakao/v2/templates/T1");
    status = "APPROVED";
    expect(await service.isAlimtalkTemplateApproved("T1", later(60_000))).toBe(false);
    expect(ask).toHaveBeenCalledTimes(1);

    const next = later(SOLAPI_TEMPLATE_RECHECK_MS);
    expect(await service.isAlimtalkTemplateApproved("T1", next)).toBe(true);
    expect(await service.isAlimtalkTemplateApproved("T1", next)).toBe(true);
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it("템플릿마다 따로 묻는다", async () => {
    const { service } = setupTemplate((id) => ({
      status: 200,
      body: { status: id === "T1" ? "APPROVED" : "REJECTED" },
    }));
    expect(await service.isAlimtalkTemplateApproved("T1", AT)).toBe(true);
    expect(await service.isAlimtalkTemplateApproved("T2", AT)).toBe(false);
  });

  it("묻지 못하거나 설정이 없으면 승인 전으로 본다(던지지 않음)", async () => {
    const { service } = setupTemplate(() => ({
      status: 403,
      body: { errorCode: "InvalidAPIKey" },
    }));
    expect(await service.isAlimtalkTemplateApproved("T1", AT)).toBe(false);
    const off = setupTemplate(() => ({ status: 200, body: { status: "APPROVED" } }), false);
    expect(await off.service.isAlimtalkTemplateApproved("T1", AT)).toBe(false);
    expect(off.ask).not.toHaveBeenCalled();
  });
});
