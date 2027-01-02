import { Body, Controller, Get, Headers, HttpCode, Param, Post, Res } from "@nestjs/common";
import { ApiExcludeController } from "@nestjs/swagger";
import type { Response } from "express";
import { AiAudiencePipe } from "@apps/backend/apis/ai/pipes/ai-audience.pipe";
import type { AiAudience } from "@apps/backend/modules/ai-connect/constants/ai-connect.constants";
import { AiClientService } from "@apps/backend/modules/ai-connect/services/ai-client.service";
import { AiOauthService } from "@apps/backend/modules/ai-connect/services/ai-oauth.service";
import { OAuthFailure } from "@apps/backend/modules/ai-connect/utils/oauth-error.util";

/**
 * AI 앱의 로그인 연결(기획 I-110). 부르는 것은 화면이 아니라 AI 회사의 서버라, 답은 우리 공통 모양으로 싸지 않고
 * 표준(RFC 6749·7009·7591·8414·9728) 그대로 준다. `/.well-known/oauth-*`는 두 웹이 여기로 넘긴다
 */
@ApiExcludeController()
@Controller("ai/:audience/oauth")
export class AiOauthController {
  constructor(
    private readonly oauth: AiOauthService,
    private readonly clients: AiClientService,
  ) {}

  @Get("server-metadata")
  serverMetadata(@Param("audience", AiAudiencePipe) audience: AiAudience, @Res() res: Response) {
    sendMetadata(res, this.oauth.serverMetadata(audience));
  }

  @Get("resource-metadata")
  resourceMetadata(@Param("audience", AiAudiencePipe) audience: AiAudience, @Res() res: Response) {
    sendMetadata(res, this.oauth.resourceMetadata(audience));
  }

  @Post("register")
  async register(
    @Param("audience", AiAudiencePipe) _audience: AiAudience,
    @Body() body: unknown,
    @Res() res: Response,
  ) {
    await answer(res, 201, async () => this.clients.register(body));
  }

  @Post("token")
  async token(
    @Param("audience", AiAudiencePipe) audience: AiAudience,
    @Body() form: Record<string, unknown>,
    @Headers("authorization") authorization: string | undefined,
    @Res() res: Response,
  ) {
    await answer(res, 200, () => this.oauth.exchange(audience, form ?? {}, authorization));
  }

  @Post("revoke")
  @HttpCode(200)
  async revoke(
    @Param("audience", AiAudiencePipe) audience: AiAudience,
    @Body() form: Record<string, unknown>,
    @Res() res: Response,
  ) {
    await answer(res, 200, async () => {
      await this.oauth.revoke(audience, form?.token);
      return {};
    });
  }
}

/** 로그인 없이 누구나 읽는 안내라 브라우저에서 도는 AI 도구도 읽게 연다 */
function sendMetadata(res: Response, body: object): void {
  res
    .set({ "Cache-Control": "public, max-age=3600", "Access-Control-Allow-Origin": "*" })
    .json(body);
}

async function answer(res: Response, status: number, run: () => Promise<object>): Promise<void> {
  res.set("Cache-Control", "no-store");
  try {
    res.status(status).json(await run());
  } catch (error) {
    if (!(error instanceof OAuthFailure)) throw error;
    res.status(error.status).json({ error: error.code, error_description: error.description });
  }
}
