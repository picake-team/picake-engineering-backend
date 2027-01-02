import { HttpException, Inject, Injectable } from "@nestjs/common";
import { createMcpHandler, McpServer, type McpHttpHandler } from "@modelcontextprotocol/server";
import { z } from "zod";
import { PrismaService } from "@apps/backend/infra/database/prisma.service";
import { localizeKnownException } from "@apps/backend/common/interceptors/error-response.interceptor";
import { SentryUtil } from "@apps/backend/common/utils/sentry.util";
import { AUDIENCE } from "@apps/backend/modules/auth/constants/auth.constants";
import type { JwtVerifiedPayload } from "@apps/backend/modules/auth/types/auth.types";
import {
  AI_CONNECT_MESSAGES,
  AI_LIMIT_PER_MINUTE,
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
  private readonly shown: Record<AiAudience, ReturnType<typeof showTool>[]>;
  /** 사람마다 최근 1분에 한 때 */
  private readonly recent = new Map<string, number[]>();

  constructor(
    private readonly prisma: PrismaService,
    @Inject(AI_TOOLS) toolbox: AiToolbox,
  ) {
    const showFor = (audience: AiAudience) =>
      toolbox[audience].map((tool) => showTool(audience, tool));
    this.shown = { consumer: showFor(AUDIENCE.CONSUMER), seller: showFor(AUDIENCE.SELLER) };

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

  async handle(
    audience: AiAudience,
    caller: AiCaller,
    request: Request,
    body: unknown,
  ): Promise<Response> {
    // 여러 요청을 묶는 것은 2025-03-26 규격에만 있었다. 묶음 안에서 서로 취소하면 답이 끝나지 않는다
    if (Array.isArray(body)) return refuse(400, -32600, "Batch requests are not supported");
    if (this.isOverLimit(caller.user, "REQUEST")) {
      return refuse(429, -32000, AI_CONNECT_MESSAGES.TOO_MANY_CALLS);
    }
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
    return this.shown[audience]
      .filter(({ tool }) => !tool.isShownByWeb)
      .map(({ tool, config, schema }) => ({ name: tool.name, ...config, inputSchema: schema }));
  }

  private createServer(audience: AiAudience, caller: AiCaller): McpServer {
    const { name, title, instructions } = AI_INSTRUCTIONS[audience];
    const server = new McpServer(
      { name, title, version: "1.0.0" },
      { instructions, capabilities: { tools: { listChanged: false } } },
    );
    for (const { tool, config } of this.shown[audience]) {
      server.registerTool(tool.name, config, (input: unknown) => this.run(tool, input, caller));
    }
    return server;
  }

  private async run(tool: AiTool, input: unknown, { connectionId, user }: AiCaller) {
    const isWrite = !tool.effect.readOnlyHint;
    if (this.isOverLimit(user, "TOOL") || (isWrite && this.isOverLimit(user, "WRITE"))) {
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

  /** 최근 1분에 한도만큼 했는지. 아직이면 이번 것을 더해 센다 */
  private isOverLimit({ aud, sub }: JwtVerifiedPayload, kind: keyof typeof AI_LIMIT_PER_MINUTE) {
    const key = `${aud}:${sub}:${kind}`;
    const since = Date.now() - MINUTE_MS;
    const times = (this.recent.get(key) ?? []).filter((at) => at > since);
    if (times.length >= AI_LIMIT_PER_MINUTE[kind]) return true;
    // 쉬고 있는 사람의 기록은 지운다
    for (const [id, list] of this.recent) {
      if (list[list.length - 1] <= since) this.recent.delete(id);
    }
    this.recent.set(key, [...times, Date.now()]);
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

/**
 * AI에 보이는 도구 설명. 입력 칸을 JSON 스키마로 바꾸는 일이 무거워 물을 때마다 하지 않고 서버를 켤 때 한 번만 한다.
 * 입력 확인은 zod가 그대로 한다
 */
function showTool(audience: AiAudience, tool: AiTool) {
  const schema = z.toJSONSchema(tool.input, { io: "input" });
  const jsonSchema = { input: () => schema, output: () => schema };
  return {
    tool,
    schema,
    config: {
      title: tool.title,
      description: tool.description,
      inputSchema: { "~standard": { ...tool.input["~standard"], jsonSchema } },
      annotations: { title: tool.title, ...tool.effect },
      // 로그인이 필요한 도구라는 표시. ChatGPT가 이것을 보고 연결 창을 띄운다
      _meta: { securitySchemes: [{ type: "oauth2", scopes: [audience] }] },
    },
  };
}

const refuse = (status: number, code: number, message: string) =>
  Response.json(
    { jsonrpc: "2.0", id: null, error: { code, message } },
    { status, headers: status === 429 ? { "Retry-After": "60" } : {} },
  );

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
