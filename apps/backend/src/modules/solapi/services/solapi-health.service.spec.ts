import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConfigService } from "@nestjs/config";
import type { OpsAlertService } from "@apps/backend/modules/ops-alert/ops-alert.service";
import {
  daysUntilKst,
  SOLAPI_HEALTH_TRIES,
  SolapiHealthService,
} from "@apps/backend/modules/solapi/services/solapi-health.service";

/** 한국 시각 2026-12-24 10:05 */
const TEN_AM = new Date("2026-12-24T01:05:00.000Z");
const ENV = {
  NODE_ENV: "production",
  SOLAPI_API_KEY: "key",
  SOLAPI_API_SECRET: "secret",
  SOLAPI_SENDER_PHONE: "02-1234-5678",
};
const sender = (over: object = {}) => ({
  senderIds: [
    { phoneNumber: "0212345678", status: "ACTIVE", expireAt: "2027-06-05T00:00:00.000Z", ...over },
  ],
});

function setup(replies: { balance?: object; senders?: object; status?: number }, env = ENV) {
  const notifyWith = vi.fn().mockResolvedValue(true);
  const service = new SolapiHealthService(
    { get: (k: string) => env[k as keyof typeof ENV] } as unknown as ConfigService,
    { notifyWith } as unknown as OpsAlertService,
  );
  const fetchMock = vi.fn(async (url: string) => {
    const body = url.includes("/cash/")
      ? (replies.balance ?? { balance: 50_000 })
      : replies.senders;
    return new Response(JSON.stringify(body ?? sender()), { status: replies.status ?? 200 });
  });
  vi.stubGlobal("fetch", fetchMock);
  /** 디스코드로 간 글 */
  const sent = () =>
    notifyWith.mock.calls.map(([, build]) => JSON.stringify(build({ environmentLabel: null })));
  return { service, notifyWith, fetchMock, sent };
}

describe("SolapiHealthService — 솔라피가 말없이 멈추기 전에(12-23 검토)", () => {
  beforeEach(() => vi.useRealTimers());
  afterEach(() => vi.unstubAllGlobals());

  it("모두 괜찮으면 조용하지만, 물어보기는 한다(안 쓴 키가 30일 뒤 꺼지지 않게)", async () => {
    const { service, notifyWith, fetchMock } = setup({});
    await expect(service.runOnce(TEN_AM)).resolves.toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(notifyWith).not.toHaveBeenCalled();
  });

  it("발신번호가 14일 뒤 끝나면 날짜와 할 일을 알린다", async () => {
    const { service, sent } = setup({ senders: sender({ expireAt: "2027-01-07T00:00:00.000Z" }) });
    await service.runOnce(TEN_AM);
    expect(sent()).toHaveLength(1);
    expect(sent()[0]).toContain("14일 뒤(1월 7일) 끝나요");
    expect(sent()[0]).toContain("연장해 주세요");
  });

  it("만료 알림은 정해 둔 날에만(13일 전에는 조용), 지난 뒤에는 날마다", async () => {
    const quiet = setup({ senders: sender({ expireAt: "2027-01-06T00:00:00.000Z" }) });
    await quiet.service.runOnce(TEN_AM);
    expect(quiet.notifyWith).not.toHaveBeenCalled();
    const late = setup({
      senders: sender({ status: "EXPIRED", expireAt: "2026-12-20T00:00:00.000Z" }),
    });
    const problems = await late.service.runOnce(TEN_AM);
    expect(problems?.map((x) => x.kind)).toEqual(["SENDER_INACTIVE", "SENDER_EXPIRING"]);
    expect(late.sent()[0]).toContain("12월 20일에 끝났어요");
  });

  it("잔액이 모자라거나 발신번호가 목록에 없으면 알린다", async () => {
    const { service, sent } = setup({
      balance: { balance: 500, point: 300 },
      senders: { senderIds: [] },
    });
    await service.runOnce(TEN_AM);
    expect(sent()[0]).toContain("800원");
    expect(sent()[0]).toContain("발신번호가 목록에 없어요");
  });

  it("잔액이 조금 적은 정도면(3천 원 아래) 월요일에만 알린다", async () => {
    const thursday = setup({ balance: { balance: 2_500 } });
    await expect(thursday.service.runOnce(TEN_AM)).resolves.toEqual([]);
    const monday = setup({ balance: { balance: 2_500 } });
    await monday.service.runOnce(new Date("2026-12-28T01:05:00.000Z"));
    expect(monday.sent()[0]).toContain("2,500원");
  });

  it("키가 꺼졌으면(400 InactiveApiKey) 세 번 이어서 실패한 뒤 알린다", async () => {
    const { service, notifyWith, sent } = setup({
      status: 400,
      balance: { errorCode: "InactiveApiKey", errorMessage: "비활성 키" },
    });
    for (let i = 1; i < SOLAPI_HEALTH_TRIES; i += 1) {
      await expect(service.runOnce(TEN_AM)).resolves.toBeNull();
    }
    expect(notifyWith).not.toHaveBeenCalled();
    await service.runOnce(TEN_AM);
    expect(sent()[0]).toContain("InactiveApiKey");
    expect(sent()[0]).toContain("API 키가 꺼졌을 수 있어요");
  });

  it("발신번호 응답이 이상하면(목록 없음) '번호가 없다'고 알리지 않고 다시 본다", async () => {
    const { service, notifyWith } = setup({ senders: {} });
    await expect(service.runOnce(TEN_AM)).resolves.toBeNull();
    expect(notifyWith).not.toHaveBeenCalled();
  });

  it("같은 번호의 끝난 등록이 같이 와도 쓸 수 있는 등록을 본다(목록이 번호별 객체여도)", async () => {
    const [ok] = sender().senderIds;
    const { service } = setup({
      senders: {
        senderIds: { a: { ...ok, status: "EXPIRED", expireAt: "2026-01-01T00:00:00.000Z" }, b: ok },
      },
    });
    await expect(service.runOnce(TEN_AM)).resolves.toEqual([]);
  });

  it("디스코드가 막혀 못 보냈으면 10분 뒤 다시 보내고, 보낸 뒤에는 그날 조용하다", async () => {
    const { service, notifyWith } = setup({ balance: { balance: 0 } });
    notifyWith.mockResolvedValueOnce(false);
    await service.runOnce(TEN_AM);
    await service.runOnce(new Date("2026-12-24T01:15:00.000Z"));
    await service.runOnce(new Date("2026-12-24T01:25:00.000Z"));
    expect(notifyWith).toHaveBeenCalledTimes(2);
  });

  it("조회도 실패하고 디스코드도 막히면 다음 차례에 바로 다시 알리고, 어제 실패는 오늘 세지 않는다", async () => {
    const down = setup({ status: 500 });
    down.notifyWith.mockResolvedValueOnce(false);
    for (let i = 0; i < SOLAPI_HEALTH_TRIES + 1; i += 1) await down.service.runOnce(TEN_AM);
    expect(down.notifyWith).toHaveBeenCalledTimes(2);
    const flaky = setup({ status: 500 });
    await flaky.service.runOnce(TEN_AM);
    await flaky.service.runOnce(TEN_AM);
    await flaky.service.runOnce(new Date("2026-12-25T01:05:00.000Z"));
    expect(flaky.notifyWith).not.toHaveBeenCalled();
  });

  it("하루 한 번, 10시대에만 본다", async () => {
    const { service, fetchMock } = setup({});
    await expect(service.runOnce(new Date("2026-12-24T00:59:00.000Z"))).resolves.toBeNull();
    await service.runOnce(TEN_AM);
    await expect(service.runOnce(new Date("2026-12-24T01:25:00.000Z"))).resolves.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await service.runOnce(new Date("2026-12-25T01:05:00.000Z"));
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it("staging은 보기만 하고 알리지 않는다, 키가 없으면(로컬) 부르지도 않는다", async () => {
    const staging = setup({ balance: { balance: 0 } }, { ...ENV, NODE_ENV: "staging" });
    await expect(staging.service.runOnce(TEN_AM)).resolves.toHaveLength(1);
    expect(staging.notifyWith).not.toHaveBeenCalled();
    const local = setup({}, { ...ENV, SOLAPI_API_KEY: "" });
    await expect(local.service.runOnce(TEN_AM)).resolves.toBeNull();
    expect(local.fetchMock).not.toHaveBeenCalled();
  });

  it("며칠 남았는지는 한국 날짜로 센다", () => {
    // 한국 1월 5일 00:30에 끝남 = UTC 1월 4일 15:30
    expect(daysUntilKst(new Date("2027-01-04T15:30:00.000Z"), TEN_AM)).toBe(12);
    expect(daysUntilKst(new Date("2026-12-24T14:59:00.000Z"), TEN_AM)).toBe(0);
  });
});
