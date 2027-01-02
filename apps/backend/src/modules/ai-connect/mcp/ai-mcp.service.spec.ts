import { BadRequestException } from "@nestjs/common";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { PrismaService } from "@apps/backend/infra/database/prisma.service";
import { AI_CONNECT_MESSAGES } from "@apps/backend/modules/ai-connect/constants/ai-connect.constants";
import { AiMcpService } from "@apps/backend/modules/ai-connect/mcp/ai-mcp.service";
import { AI_EFFECT, defineAiTool } from "@apps/backend/modules/ai-connect/mcp/ai-tool";

describe("AiMcpService", () => {
  const save = vi.fn();
  const write = vi.fn();
  let service: AiMcpService;

  const send = (body: unknown, connectionId = "c1", sub = "s1") =>
    service.handle(
      "seller",
      { connectionId, user: { sub, aud: "seller", type: "access" } },
      new Request("http://picake/mcp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
        },
      }),
      body,
    );
  const call = async (name: string, args: object = {}, connectionId?: string, sub?: string) => {
    const response = await send(
      { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } },
      connectionId,
      sub,
    );
    const body = await response.text();
    const { result } = JSON.parse(body.includes("data: ") ? body.split("data: ")[1] : body);
    return { text: result.content[0].text as string, isError: result.isError === true };
  };

  beforeEach(() => {
    vi.clearAllMocks();
    save.mockResolvedValue({});
    write.mockResolvedValue("바꿨어요");
    const tool = { title: "t", description: "d", input: {} };
    service = new AiMcpService({ aiToolCall: { create: save } } as unknown as PrismaService, {
      consumer: [],
      seller: [
        defineAiTool({ ...tool, name: "look", effect: AI_EFFECT.READ, run: async () => "봤어요" }),
        defineAiTool({ ...tool, name: "change", effect: AI_EFFECT.CHANGE, run: write }),
      ],
    });
  });

  it("쓰는 일은 1분에 20번까지, 보는 일은 더 할 수 있다. AI를 여러 개 이어도 한 사람 몫은 하나다", async () => {
    const tooMany = { text: AI_CONNECT_MESSAGES.TOO_MANY_CALLS, isError: true };
    for (let i = 0; i < 20; i += 1) {
      expect((await call("change", {}, `c${i % 2}`)).isError).toBe(false);
    }
    expect(await call("change", {}, "c0")).toEqual(tooMany);
    expect(await call("change", {}, "c-new")).toEqual(tooMany);
    expect(write).toHaveBeenCalledTimes(20);
    expect((await call("look")).isError).toBe(false);
    expect((await call("change", {}, "c9", "s2")).isError).toBe(false);
  });

  it("도구가 아닌 요청도 1분에 120번까지", async () => {
    const ping = { jsonrpc: "2.0", id: 1, method: "ping" };
    for (let i = 0; i < 120; i += 1) expect((await send(ping)).status).toBe(200);
    const refused = await send(ping);
    expect(refused.status).toBe(429);
    expect(refused.headers.get("retry-after")).toBe("60");
    expect((await send(ping, "c2", "s2")).status).toBe(200);
  });

  it("묶어 보낸 요청은 받지 않는다(안에서 서로 취소하면 답이 끝나지 않는다)", async () => {
    const refused = await send([
      { jsonrpc: "2.0", id: 1, method: "ping" },
      { jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: 1 } },
    ]);
    expect(refused.status).toBe(400);
    expect(await refused.json()).toMatchObject({ error: { code: -32600 } });
  });

  it("도구 목록은 한 번만 만들어, 로그인 전과 뒤에 같은 것을 준다", async () => {
    const shown = service.listTools("seller");
    expect(service.listTools("seller")[1].inputSchema).toBe(shown[1].inputSchema);
    for (let i = 0; i < 2; i += 1) {
      const body = await (await send({ jsonrpc: "2.0", id: 1, method: "tools/list" })).text();
      const { result } = JSON.parse(body.includes("data: ") ? body.split("data: ")[1] : body);
      expect(result.tools).toEqual(JSON.parse(JSON.stringify(shown)));
    }
  });

  it("서비스가 낸 안내는 그대로, 우리 쪽 오류는 속내를 적지 않는다", async () => {
    write.mockRejectedValueOnce(new BadRequestException("사진이 없어요"));
    expect(await call("change")).toEqual({ text: "사진이 없어요", isError: true });
    write.mockRejectedValueOnce(new Error("password=1234 at db.internal"));
    const { text } = await call("change");
    expect(text).toContain("잠깐 문제가 생겼어요");
    expect(text).not.toContain("1234");
    expect(save.mock.calls.map(([{ data }]) => data.isSuccess)).toEqual([false, false]);
  });

  it("없는 칸을 보내면 일을 하지 않고, 기록이 실패해도 한 일은 그대로 알린다", async () => {
    expect((await call("change", { admin: true })).isError).toBe(true);
    expect(write).not.toHaveBeenCalled();
    save.mockRejectedValueOnce(new Error("db"));
    expect(await call("change")).toEqual({ text: "바꿨어요", isError: false });
  });
});
