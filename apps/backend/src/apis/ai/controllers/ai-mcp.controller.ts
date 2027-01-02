import { All, Controller, Get, Param, Req, Res } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { ApiExcludeController } from "@nestjs/swagger";
import { Throttle } from "@nestjs/throttler";
import type { Request as ExpressRequest, Response as ExpressResponse } from "express";
import { AiAudiencePipe } from "@apps/backend/apis/ai/pipes/ai-audience.pipe";
import {
  aiAddresses,
  type AiAudience,
} from "@apps/backend/modules/ai-connect/constants/ai-connect.constants";
import { AiMcpService } from "@apps/backend/modules/ai-connect/mcp/ai-mcp.service";
import { AiOauthService } from "@apps/backend/modules/ai-connect/services/ai-oauth.service";

/** 답을 기다리는 가장 긴 시간(가장 오래 걸리는 일은 디자인 사진 3장 옮기기, 30초) */
const ANSWER_TIMEOUT_MS = 60_000;

/** 로그인한 AI가 일하는 주소(기획 I-110). 바깥 주소는 `picakes.com/mcp`·`seller.picakes.com/mcp`이고 웹이 여기로 넘긴다 */
@ApiExcludeController()
@Controller("ai/:audience")
export class AiMcpController {
  constructor(
    private readonly mcp: AiMcpService,
    private readonly oauth: AiOauthService,
    private readonly config: ConfigService,
  ) {}

  @Get("tools")
  tools(@Param("audience", AiAudiencePipe) audience: AiAudience, @Res() res: ExpressResponse) {
    res.set("Cache-Control", "public, max-age=300").json({ tools: this.mcp.listTools(audience) });
  }

  /** 여러 사람의 AI가 같은 Vercel 주소로 들어와 접속 주소별 한도는 넉넉히 둔다. 사람마다의 한도는 `AiMcpService`가 센다 */
  @All("mcp")
  @Throttle({ default: { limit: 1200, ttl: 60_000 } })
  async handle(
    @Param("audience", AiAudiencePipe) audience: AiAudience,
    @Req() req: ExpressRequest,
    @Res() res: ExpressResponse,
  ) {
    const token = /^Bearer (\S+)$/i.exec(req.headers.authorization ?? "")?.[1];
    const caller = token ? await this.oauth.verify(audience, token) : null;
    if (!caller) return this.askToConnect(audience, Boolean(token), req, res);

    const signal = whenGone(res);
    const answer = await this.mcp.handle(audience, caller, toWebRequest(req, signal), req.body);
    const body = Buffer.from(await answer.arrayBuffer());
    if (signal.aborted) {
      res.status(504).end();
      return;
    }
    res.status(answer.status);
    answer.headers.forEach((value, name) => res.setHeader(name, value));
    res.send(body);
  }

  /** 로그인이 필요하다고 알린다. AI 앱은 이것을 보고 "연결하기"를 띄운다 */
  private askToConnect(
    audience: AiAudience,
    hasBadToken: boolean,
    req: ExpressRequest,
    res: ExpressResponse,
  ): void {
    const { resourceMetadata } = aiAddresses(this.config, audience);
    const where = `resource_metadata="${resourceMetadata}", scope="${audience}"`;
    const badToken =
      `Bearer error="invalid_token", ` +
      `error_description="Connect your Picake account to continue", ${where}`;
    const { id, method } = (req.body ?? {}) as { id?: unknown; method?: unknown };
    // ChatGPT는 도구를 부를 때 401이 아니라 답 속의 이 표시를 보고 연결 창을 띄운다
    if (method === "tools/call" && /^openai-mcp/i.test(req.headers["user-agent"] ?? "")) {
      res.json({
        jsonrpc: "2.0",
        id,
        result: {
          content: [{ type: "text", text: "픽케이크 계정을 연결해 주세요." }],
          isError: true,
          _meta: { "mcp/www_authenticate": [badToken] },
        },
      });
      return;
    }
    // 출입증 없이 처음 온 것이면 잘못됐다는 말은 붙이지 않는다(RFC 6750 3.1)
    res
      .set("WWW-Authenticate", hasBadToken ? badToken : `Bearer ${where}`)
      .status(401)
      .json({ error: hasBadToken ? "invalid_token" : "login_required" });
  }
}

/** 물어본 쪽이 연결을 끊거나 답이 너무 늦으면 켜진다. 끝나지 않는 답을 붙잡아 두지 않게 */
function whenGone(res: ExpressResponse): AbortSignal {
  const gone = new AbortController();
  const timer = setTimeout(() => gone.abort(), ANSWER_TIMEOUT_MS);
  res.once("close", () => {
    clearTimeout(timer);
    gone.abort();
  });
  return gone.signal;
}

/** MCP 꾸러미는 표준 Request를 받는다. 본문은 이미 읽어 따로 넘긴다 */
function toWebRequest(req: ExpressRequest, signal: AbortSignal): Request {
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) {
    if (typeof value === "string") headers.set(name, value);
  }
  return new Request(`http://picake${req.originalUrl}`, { method: req.method, headers, signal });
}
