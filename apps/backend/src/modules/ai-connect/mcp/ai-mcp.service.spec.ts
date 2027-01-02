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

  const call = async (connectionId: string, name: string, args: object = {}) => {
    const request = new Request("http://picake/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
    });
    const response = await service.handle(
      "seller",
      { connectionId, user: { sub: "s1", aud: "seller", type: "access" } },
      request,
      { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } },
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

  it("쓰는 일은 1분에 20번까지, 보는 일은 더 할 수 있다. 연결마다 따로 센다", async () => {
    for (let i = 0; i < 20; i += 1) expect((await call("c1", "change")).isError).toBe(false);
    expect(await call("c1", "change")).toEqual({
      text: AI_CONNECT_MESSAGES.TOO_MANY_CALLS,
      isError: true,
    });
    expect(write).toHaveBeenCalledTimes(20);
    expect((await call("c1", "look")).isError).toBe(false);
    expect((await call("c2", "change")).isError).toBe(false);
  });

  it("서비스가 낸 안내는 그대로, 우리 쪽 오류는 속내를 적지 않는다", async () => {
    write.mockRejectedValueOnce(new BadRequestException("사진이 없어요"));
    expect(await call("c1", "change")).toEqual({ text: "사진이 없어요", isError: true });
    write.mockRejectedValueOnce(new Error("password=1234 at db.internal"));
    const { text } = await call("c1", "change");
    expect(text).toContain("잠깐 문제가 생겼어요");
    expect(text).not.toContain("1234");
    expect(save.mock.calls.map(([{ data }]) => data.isSuccess)).toEqual([false, false]);
  });

  it("없는 칸을 보내면 일을 하지 않고, 기록이 실패해도 한 일은 그대로 알린다", async () => {
    expect((await call("c1", "change", { admin: true })).isError).toBe(true);
    expect(write).not.toHaveBeenCalled();
    save.mockRejectedValueOnce(new Error("db"));
    expect(await call("c1", "change")).toEqual({ text: "바꿨어요", isError: false });
  });
});
