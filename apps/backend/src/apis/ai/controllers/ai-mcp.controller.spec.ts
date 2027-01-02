import { EventEmitter } from "node:events";
import type { ConfigService } from "@nestjs/config";
import type { Request as ExpressRequest, Response as ExpressResponse } from "express";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AiMcpController } from "@apps/backend/apis/ai/controllers/ai-mcp.controller";
import type { AiMcpService } from "@apps/backend/modules/ai-connect/mcp/ai-mcp.service";
import type { AiOauthService } from "@apps/backend/modules/ai-connect/services/ai-oauth.service";

/** 요청을 멈추라고 할 때까지 끝나지 않는 답 */
const endless = (request: Request) =>
  new Response(
    new ReadableStream({
      start: (stream) => request.signal.addEventListener("abort", () => stream.close()),
    }),
  );

describe("AiMcpController", () => {
  afterEach(() => vi.useRealTimers());

  const ask = (answer: (request: Request) => Response) => {
    const controller = new AiMcpController(
      {
        handle: async (_a: unknown, _c: unknown, request: Request) => answer(request),
      } as unknown as AiMcpService,
      { verify: async () => ({ connectionId: "c1" }) } as unknown as AiOauthService,
      {} as ConfigService,
    );
    const res = Object.assign(new EventEmitter(), {
      code: 0,
      status: (code: number) => Object.assign(res, { code }),
      setHeader: vi.fn(),
      send: vi.fn(),
      end: vi.fn(),
    });
    const req = {
      method: "POST",
      originalUrl: "/v1/ai/seller/mcp",
      headers: { authorization: "Bearer token" },
      body: {},
    };
    const done = controller.handle(
      "seller",
      req as unknown as ExpressRequest,
      res as unknown as ExpressResponse,
    );
    return { res, done };
  };

  it("답을 그대로 전한다", async () => {
    const { res, done } = ask(() => new Response("ok", { status: 202, headers: { "X-A": "1" } }));
    await done;
    expect(res.code).toBe(202);
    expect(res.setHeader).toHaveBeenCalledWith("x-a", "1");
    expect(String(res.send.mock.calls[0][0])).toBe("ok");
  });

  it("물어본 쪽이 끊으면 끝나지 않는 답을 놓아준다", async () => {
    const { res, done } = ask(endless);
    setTimeout(() => res.emit("close"), 5);
    await done;
    expect(res.code).toBe(504);
    expect(res.send).not.toHaveBeenCalled();
  });

  it("1분이 지나도 답이 없으면 그만둔다", async () => {
    vi.useFakeTimers();
    const { res, done } = ask(endless);
    await vi.advanceTimersByTimeAsync(60_000);
    await done;
    expect(res.code).toBe(504);
  });
});
