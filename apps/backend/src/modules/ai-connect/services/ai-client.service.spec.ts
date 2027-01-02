import type { ConfigService } from "@nestjs/config";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AiClientService } from "@apps/backend/modules/ai-connect/services/ai-client.service";
import { OAuthFailure } from "@apps/backend/modules/ai-connect/utils/oauth-error.util";
import type { OpsAlertService } from "@apps/backend/modules/ops-alert/ops-alert.service";

const CLIENT = "https://chatgpt.com/oauth/client.json";
const REDIRECT = "https://chatgpt.com/connector_platform_oauth_redirect";

describe("AiClientService", () => {
  const fetchMock = vi.fn();
  const notifyAiRefused = vi.fn();
  let service: AiClientService;

  /** AI가 자기 주소에 둔 소개 글 */
  const answer = (document: unknown) =>
    fetchMock.mockImplementation(async () => new Response(JSON.stringify(document)));
  const codeOf = (run: Promise<unknown>) =>
    run.then(
      () => "ok",
      (error: unknown) => (error instanceof OAuthFailure ? error.code : String(error)),
    );

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("fetch", fetchMock);
    service = new AiClientService(
      { getOrThrow: () => "secret" } as unknown as ConfigService,
      { notifyAiRefused } as unknown as OpsAlertService,
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  it("소개 글에 적힌 주소로만 돌려보내고, 한 번 읽은 글은 다시 읽지 않는다", async () => {
    answer({ client_id: CLIENT, redirect_uris: [REDIRECT] });
    expect(await service.identify(CLIENT, REDIRECT)).toBe("chatgpt");
    expect(await service.identify(CLIENT, REDIRECT)).toBe("chatgpt");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(await codeOf(service.identify(CLIENT, "https://chatgpt.com/connector/oauth/x1"))).toBe(
      "invalid_redirect_uri",
    );
  });

  it("소개 글의 번호가 다르거나 읽지 못하면 잇지 않는다", async () => {
    answer({ client_id: "https://chatgpt.com/other.json", redirect_uris: [REDIRECT] });
    expect(await codeOf(service.identify(CLIENT, REDIRECT))).toBe("temporarily_unavailable");
    fetchMock.mockRejectedValue(new Error("timeout"));
    expect(await codeOf(service.identify(CLIENT, REDIRECT))).toBe("temporarily_unavailable");
  });

  it("아는 AI의 주소가 아니면 읽으러 가지 않는다(서버가 아무 주소나 열지 않게)", async () => {
    for (const clientId of [
      "https://evil.example/client.json",
      "http://chatgpt.com/oauth/client.json",
      "https://chatgpt.com:8443/oauth/client.json",
      "https://user@chatgpt.com/oauth/client.json",
      "https://chatgpt.com.evil.example/client.json",
      "https://chatgpt.com/",
      "http://169.254.169.254/latest/meta-data",
      "not-a-url",
    ]) {
      expect(await codeOf(service.identify(clientId, REDIRECT)), clientId).toBe("invalid_client");
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("모르는 AI가 오면 운영자에게 알리되, 같은 곳은 한 번·모두 다섯 번까지만", async () => {
    for (let i = 0; i < 8; i += 1) {
      await codeOf(service.identify(CLIENT, `https://ai${i}.example/callback`));
      await codeOf(service.identify(CLIENT, `https://ai${i}.example/callback`));
    }
    expect(notifyAiRefused.mock.calls.map(([host]) => host)).toEqual([
      "ai0.example",
      "ai1.example",
      "ai2.example",
      "ai3.example",
      "ai4.example",
    ]);
  });
});
