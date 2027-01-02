import { HttpException, Inject, Injectable } from "@nestjs/common";
import { createMcpHandler, McpServer, type McpHttpHandler } from "@modelcontextprotocol/server";
import { z } from "zod";
import { PrismaService } from "@apps/backend/infra/database/prisma.service";
import { localizeKnownException } from "@apps/backend/common/interceptors/error-response.interceptor";
import { SentryUtil } from "@apps/backend/common/utils/sentry.util";
import { AUDIENCE } from "@apps/backend/modules/auth/constants/auth.constants";
import {
  AI_CALL_LIMIT_PER_MINUTE,
  AI_CONNECT_MESSAGES,
  type AiAudience,
} from "@apps/backend/modules/ai-connect/constants/ai-connect.constants";
import type { AiTool } from "@apps/backend/modules/ai-connect/mcp/ai-tool";
import { AI_INSTRUCTIONS } from "@apps/backend/modules/ai-connect/mcp/ai-instructions.constants";
import type { AiCaller } from "@apps/backend/modules/ai-connect/services/ai-oauth.service";

/** 도구 묶음을 넣는 자리(`AiMcpModule`) */
export const AI_TOOLS = Symbol("AI_TOOLS");
export type AiToolbox = Record<AiAudience, AiTool[]>;

const MINUTE_MS = 60_000;

/** 로그인한 AI의 MCP 요청을 받아 도구를 돌린다(기획 I-110). 출입증 확인은 컨트롤러가 먼저 한다 */
@Injectable()
export class AiMcpService {
  private readonly handlers: Record<AiAudience, McpHttpHandler>;
  /** 연결마다 최근 1분에 부른 때 */
  private readonly recent = new Map<string, { at: number; isWrite: boolean }[]>();

  constructor(
    private readonly prisma: PrismaService,
    @Inject(AI_TOOLS) private readonly toolbox: AiToolbox,
  ) {
    const handlerFor = (audience: AiAudience) =>
      createMcpHandler(
        ({ authInfo }) => this.createServer(audience, authInfo!.extra as unknown as AiCaller),
        // 목록이 바뀌었다고 알릴 일이 없어 열어 둔 연결(subscriptions)은 받지 않는다
        { maxSubscriptions: 0 },
      );
    this.handlers = {
      consumer: handlerFor(AUDIENCE.CONSUMER),
      seller: handlerFor(AUDIENCE.SELLER),
    };
  }

  handle(audience: AiAudience, caller: AiCaller, request: Request, body: unknown) {
    return this.handlers[audience].fetch(request, {
      parsedBody: body,
      authInfo: {
        token: "",
        clientId: caller.connectionId,
        scopes: [audience],
        extra: caller as unknown as Record<string, unknown>,
      },
    });
  }

  /** 로그인 전에 보이는 목록. 손님 쪽은 로그인 없는 도구와 한 주소에 같이 있어 웹이 이것을 받아 더한다 */
  listTools(audience: AiAudience) {
    return this.toolbox[audience]
      .filter((tool) => !tool.isShownByWeb)
      .map((tool) => ({
        name: tool.name,
        title: tool.title,
        description: tool.description,
        inputSchema: z.toJSONSchema(tool.input, { io: "input" }),
        annotations: tool.effect,
        _meta: loginMeta(audience),
      }));
  }

  private createServer(audience: AiAudience, caller: AiCaller): McpServer {
    const { name, title, instructions } = AI_INSTRUCTIONS[audience];
    const server = new McpServer(
      { name, title, version: "1.0.0" },
      { instructions, capabilities: { tools: { listChanged: false } } },
    );
    for (const tool of this.toolbox[audience]) {
      server.registerTool(
        tool.name,
        {
          title: tool.title,
          description: tool.description,
          inputSchema: tool.input,
          annotations: tool.effect,
          _meta: loginMeta(audience),
        },
        (input: unknown) => this.run(tool, input, caller),
      );
    }
    return server;
  }

  private async run(tool: AiTool, input: unknown, { connectionId, user }: AiCaller) {
    if (this.isOverLimit(connectionId, !tool.effect.readOnlyHint)) {
      return { content: [text(AI_CONNECT_MESSAGES.TOO_MANY_CALLS)], isError: true };
    }
    try {
      const result = await tool.run(input, user);
      await this.record(connectionId, tool.name, true, result.targetId);
      return { content: [text(result.text)] };
    } catch (error) {
      await this.record(connectionId, tool.name, false);
      return { content: [text(readableError(error, tool.name))], isError: true };
    }
  }

  private isOverLimit(connectionId: string, isWrite: boolean): boolean {
    const now = Date.now();
    const calls = (this.recent.get(connectionId) ?? []).filter((c) => now - c.at < MINUTE_MS);
    const writes = calls.filter((c) => c.isWrite).length;
    if (
      calls.length >= AI_CALL_LIMIT_PER_MINUTE.ALL ||
      (isWrite && writes >= AI_CALL_LIMIT_PER_MINUTE.WRITE)
    ) {
      return true;
    }
    // 쉬고 있는 연결의 기록은 지운다
    for (const [id, list] of this.recent) {
      if (now - list[list.length - 1].at >= MINUTE_MS) this.recent.delete(id);
    }
    this.recent.set(connectionId, [...calls, { at: now, isWrite }]);
    return false;
  }

  /** 무엇을 했는지만 남긴다(값은 남기지 않음). 기록이 실패해도 한 일은 그대로다 */
  private async record(connectionId: string, tool: string, isSuccess: boolean, targetId?: string) {
    try {
      await this.prisma.aiToolCall.create({ data: { connectionId, tool, isSuccess, targetId } });
    } catch (error) {
      SentryUtil.captureException(error, "warning", { module: "ai-connect", operation: "record" });
    }
  }
}

/** 로그인이 필요한 도구라는 표시. ChatGPT가 이것을 보고 연결 창을 띄운다 */
const loginMeta = (audience: AiAudience) => ({
  securitySchemes: [{ type: "oauth2", scopes: [audience] }],
});

const text = (value: string) => ({ type: "text" as const, text: value });

/** 서비스가 낸 안내 글은 그대로 AI에 준다. 우리 쪽 오류는 까닭을 적지 않고 Sentry로 남긴다 */
function readableError(error: unknown, operation: string): string {
  const known = localizeKnownException(error);
  if (known instanceof HttpException && known.getStatus() < 500) {
    const body = known.getResponse();
    const message = typeof body === "string" ? body : (body as { message?: unknown }).message;
    return Array.isArray(message) ? message.join("\n") : String(message ?? known.message);
  }
  SentryUtil.captureException(error, "error", { module: "ai-connect", operation });
  return "픽케이크 서버에서 잠깐 문제가 생겼어요. 조금 뒤 다시 해 주세요.";
}
