import { createHash, randomBytes } from "node:crypto";
import type { INestApplication } from "@nestjs/common";
import request from "supertest";

import type { AiAudience } from "@apps/backend/modules/ai-connect/constants/ai-connect.constants";
import { JwtUtil } from "@apps/backend/modules/auth/utils/jwt.util";

/** AI 앱이 하는 일(등록 → 연결 화면 → 출입증 → 도구 부르기)을 그대로 따라 하는 e2e 도우미(기획 I-110) */

export const CLAUDE_CALLBACK = "https://claude.ai/api/mcp/auth_callback";

export const loginAs = async (app: INestApplication, aud: AiAudience, sub: string) =>
  `Bearer ${await app.get(JwtUtil).generateAccessToken({ sub, aud })}`;

export async function registerAi(
  app: INestApplication,
  audience: AiAudience,
  redirectUris: unknown = [CLAUDE_CALLBACK],
) {
  return request(app.getHttpServer())
    .post(`/v1/ai/${audience}/oauth/register`)
    .send({ client_name: "Claude", redirect_uris: redirectUris });
}

/** 등록하고 연결 화면에 낼 값까지 */
export async function startConnect(app: INestApplication, audience: AiAudience) {
  const { body } = await registerAi(app, audience);
  const verifier = randomBytes(32).toString("base64url");
  const clientId = body.client_id as string;
  const connectRequest = {
    clientId,
    redirectUri: CLAUDE_CALLBACK,
    responseType: "code",
    codeChallenge: createHash("sha256").update(verifier).digest("base64url"),
    codeChallengeMethod: "S256",
    state: "state-1",
  };
  return { clientId, verifier, connectRequest };
}

export const askToken = (
  app: INestApplication,
  audience: AiAudience,
  form: Record<string, string>,
) => request(app.getHttpServer()).post(`/v1/ai/${audience}/oauth/token`).type("form").send(form);

/** 사람이 허락을 누른 뒤 AI가 출입증을 받을 때까지 */
export async function connectAi(app: INestApplication, audience: AiAudience, accountId: string) {
  const { clientId, verifier, connectRequest } = await startConnect(app, audience);
  const approved = await request(app.getHttpServer())
    .post(`/v1/${audience}/ai-connections/approve`)
    .set("Authorization", await loginAs(app, audience, accountId))
    .send(connectRequest);
  const back = new URL(approved.body.data.redirectUrl as string);
  const code = back.searchParams.get("code")!;
  const exchange = {
    grant_type: "authorization_code",
    code,
    code_verifier: verifier,
    client_id: clientId,
    redirect_uri: CLAUDE_CALLBACK,
  };
  const { body } = await askToken(app, audience, exchange);
  return {
    clientId,
    exchange,
    back,
    access: body.access_token as string,
    refresh: body.refresh_token as string,
  };
}

export function callMcp(
  app: INestApplication,
  audience: AiAudience,
  token: string | null,
  method: string,
  params: object = {},
) {
  const call = request(app.getHttpServer())
    .post(`/v1/ai/${audience}/mcp`)
    .set("Accept", "application/json, text/event-stream");
  if (token) call.set("Authorization", `Bearer ${token}`);
  return call.send({ jsonrpc: "2.0", id: 1, method, params });
}

/** 답은 JSON이거나(2026-07-28부터) 이벤트 한 줄이다(그 전 버전) */
export const mcpAnswer = (res: request.Response) =>
  res.type === "text/event-stream" ? JSON.parse(res.text.split("data: ")[1]) : res.body;

/** 도구 하나를 부르고 글과 실패 여부만 */
export async function callTool(
  app: INestApplication,
  audience: AiAudience,
  token: string,
  name: string,
  args: object = {},
): Promise<{ text: string; isError: boolean }> {
  const answer = mcpAnswer(
    await callMcp(app, audience, token, "tools/call", { name, arguments: args }),
  );
  if (!answer.result) throw new Error(`${name}: ${JSON.stringify(answer)}`);
  return { text: answer.result.content[0].text, isError: answer.result.isError === true };
}
