import request from "supertest";
import { describe, expect, it } from "vitest";

import { PrismaService } from "@apps/backend/infra/database/prisma.service";
import { AI_CONNECT_MESSAGES } from "@apps/backend/modules/ai-connect/constants/ai-connect.constants";
import { hashAiToken } from "@apps/backend/modules/ai-connect/utils/ai-token.util";
import { AUTH_ERROR_MESSAGES } from "@apps/backend/modules/auth/constants/auth.constants";
import { LoginSessionService } from "@apps/backend/modules/login-session/services/login-session.service";
import { setupActAs } from "@apps/backend/test/e2e/act-as.helper";
import {
  askToken,
  callMcp,
  callTool,
  CLAUDE_CALLBACK,
  connectAi,
  loginAs,
  mcpAnswer,
  registerAi,
  startConnect,
} from "@apps/backend/test/e2e/ai-connect.helper";
import { getTestApp } from "@apps/backend/test/e2e/app";
import {
  createTestConsumer,
  createTestSeller,
  createTestStore,
} from "@apps/backend/test/integration/factories";

/** AI 앱의 로그인 연결(기획 I-110, OAuth 2.1): 등록 → 허락 → 출입증 → 갱신 → 끊기 */
describe("AI 연결 (e2e)", () => {
  async function setup() {
    const app = getTestApp();
    const prisma = app.get(PrismaService);
    const seller = await createTestSeller(prisma);
    await createTestStore(prisma, seller.id, { name: "구름 케이크" });
    const consumer = await createTestConsumer(prisma);
    return { app, prisma, seller, consumer, server: app.getHttpServer() };
  }

  it("AI가 로그인 방법을 알아낼 수 있다: 출입증 없는 요청 → 안내 글 두 개", async () => {
    const { app, server } = await setup();

    const refused = await callMcp(app, "seller", null, "tools/list");
    expect(refused.status).toBe(401);
    const where =
      'resource_metadata="http://localhost:3002/.well-known/oauth-protected-resource/mcp", scope="seller"';
    expect(refused.headers["www-authenticate"]).toBe(`Bearer ${where}`);
    // 출입증을 보냈는데 쓸 수 없는 것이면 그렇다고 알린다
    const expired = await callMcp(app, "seller", "expired", "tools/list");
    expect(expired.headers["www-authenticate"]).toMatch(/^Bearer error="invalid_token", /);
    expect(expired.headers["www-authenticate"]).toContain(where);

    const resource = await request(server).get("/v1/ai/seller/oauth/resource-metadata");
    expect(resource.body).toMatchObject({
      resource: "http://localhost:3002/mcp",
      authorization_servers: ["http://localhost:3002"],
    });
    const metadata = await request(server).get("/v1/ai/seller/oauth/server-metadata");
    expect(metadata.headers["access-control-allow-origin"]).toBe("*");
    expect(metadata.body).toMatchObject({
      issuer: "http://localhost:3002",
      authorization_endpoint: "http://localhost:3002/ai/connect",
      token_endpoint: "http://localhost:3000/v1/ai/seller/oauth/token",
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none", "client_secret_basic", "client_secret_post"],
      client_id_metadata_document_supported: true,
      authorization_response_iss_parameter_supported: true,
    });
    expect((await request(server).get("/v1/ai/admin/oauth/server-metadata")).status).toBe(404);

    // 로그인 전에도 무엇을 할 수 있는지 보인다(웹이 손님 주소의 목록에 더한다)
    const { body } = await request(server).get("/v1/ai/consumer/tools");
    const tool = body.tools.find(({ name }: { name: string }) => name === "cancel_my_booking");
    expect(tool).toMatchObject({
      annotations: { readOnlyHint: false, destructiveHint: true },
      _meta: { securitySchemes: [{ type: "oauth2", scopes: ["consumer"] }] },
      inputSchema: { type: "object", additionalProperties: false },
    });
  });

  it("손님 도구는 카카오 PlayMCP 등록 기준을 지킨다(웹의 8개와 합쳐 20개까지, 표시 다섯, 서비스 이름)", async () => {
    const { server } = await setup();
    const { body } = await request(server).get("/v1/ai/consumer/tools");
    expect(body.tools.length).toBeLessThanOrEqual(12);
    for (const tool of body.tools) {
      expect(tool.name).toMatch(/^[A-Za-z0-9_-]{1,128}$/);
      expect(tool.description, tool.name).toContain("Picake(픽케이크)");
      expect(tool.description.length).toBeLessThanOrEqual(1024);
      expect(Object.keys(tool.annotations).sort(), tool.name).toEqual([
        "destructiveHint",
        "idempotentHint",
        "openWorldHint",
        "readOnlyHint",
        "title",
      ]);
    }
  });

  it("ChatGPT에는 도구를 불렀을 때 답 속에 로그인 안내를 넣는다", async () => {
    const { app } = await setup();
    const res = await callMcp(app, "consumer", null, "tools/call", {
      name: "list_my_bookings",
      arguments: {},
    }).set("User-Agent", "openai-mcp/1.0.0 (ChatGPT)");
    expect(res.status).toBe(200);
    expect(res.body.result.isError).toBe(true);
    expect(res.body.result._meta["mcp/www_authenticate"][0]).toContain("resource_metadata=");
  });

  it("허락하면 그 사람의 계정으로 일하고, 설정에 보인다", async () => {
    const { app, server, prisma, seller } = await setup();
    const { connectRequest } = await startConnect(app, "seller");
    const auth = await loginAs(app, "seller", seller.id);

    const preview = await request(server)
      .post("/v1/seller/ai-connections/preview")
      .set("Authorization", auth)
      .send(connectRequest);
    expect(preview.body.data).toEqual({
      appName: "Claude",
      company: "Anthropic, PBC(미국, privacy@anthropic.com)",
      host: "claude.ai",
      isLocal: false,
      cancelUrl: `${CLAUDE_CALLBACK}?error=access_denied&state=state-1&iss=http%3A%2F%2Flocalhost%3A3002`,
    });

    const { access, refresh, back } = await connectAi(app, "seller", seller.id);
    expect(back.origin + back.pathname).toBe(CLAUDE_CALLBACK);
    expect(back.searchParams.get("state")).toBe("state-1");
    expect(back.searchParams.get("iss")).toBe("http://localhost:3002");

    const { result } = mcpAnswer(
      await callMcp(app, "seller", access, "initialize", {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "test", version: "1" },
      }),
    );
    expect(result.serverInfo.name).toBe("picake-seller");
    expect(result.instructions).toContain("get_today");

    expect((await callTool(app, "seller", access, "get_shop")).text).toContain("구름 케이크");

    const list = await request(server).get("/v1/seller/ai-connections").set("Authorization", auth);
    expect(list.body.data.address).toBe("http://localhost:3002/mcp");
    expect(list.body.data.connections).toEqual([
      expect.objectContaining({
        app: "claude",
        appName: "Claude",
        lastUsedAt: expect.any(String),
      }),
    ]);

    // 표에는 원문을 두지 않고, 한 일은 무엇을 했는지만 남는다
    const saved = JSON.stringify(await prisma.aiToken.findMany());
    expect(saved).not.toContain(access);
    expect(saved).not.toContain(refresh);
    expect(await prisma.aiToolCall.findMany({ select: { tool: true, isSuccess: true } })).toEqual([
      { tool: "get_shop", isSuccess: true },
    ]);
  });

  it("묶어 보낸 요청은 거절하고, 그 뒤에도 답한다", async () => {
    const { app, server, seller } = await setup();
    const { access } = await connectAi(app, "seller", seller.id);
    const batch = await request(server)
      .post("/v1/ai/seller/mcp")
      .set("Authorization", `Bearer ${access}`)
      .set("Accept", "application/json, text/event-stream")
      .send([
        { jsonrpc: "2.0", id: 1, method: "ping" },
        { jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: 1 } },
      ]);
    expect(batch.status).toBe(400);
    expect((await callMcp(app, "seller", access, "tools/list")).status).toBe(200);
  });

  it("모르는 AI는 등록도 허락도 안 된다", async () => {
    const { app, server, consumer } = await setup();
    for (const uris of [
      ["https://evil.example/callback"],
      ["https://claude.ai.evil.example/api/mcp/auth_callback"],
      [CLAUDE_CALLBACK, "https://evil.example/callback"],
      ["javascript:alert(1)"],
      ["http://localhost:99999/"],
      [],
      null,
    ]) {
      const res = await registerAi(app, "consumer", uris);
      expect(res.status, String(uris)).toBe(400);
      expect(res.body.error).toBe("invalid_redirect_uri");
    }

    const { connectRequest } = await startConnect(app, "consumer");
    const auth = await loginAs(app, "consumer", consumer.id);
    const approve = (changed: object) =>
      request(server)
        .post("/v1/consumer/ai-connections/approve")
        .set("Authorization", auth)
        .send({ ...connectRequest, ...changed });
    const refused = await approve({ redirectUri: "https://evil.example/callback" });
    expect(refused.status).toBe(400);
    expect(refused.body.data.message).toBe(AI_CONNECT_MESSAGES.UNKNOWN_APP);
    // 등록한 주소가 아닌 아는 주소, 꾸며 낸 번호, 다른 가게 주소, PKCE 없이
    for (const changed of [
      { redirectUri: "https://chatgpt.com/connector_platform_oauth_redirect" },
      { clientId: `${connectRequest.clientId}x` },
      { clientId: "picake.W10.x" },
      { clientId: "https://evil.example/client.json" },
      { resource: "https://evil.example/mcp" },
      { codeChallengeMethod: "plain" },
      { codeChallenge: undefined, codeChallengeMethod: undefined },
      { responseType: "token" },
    ]) {
      const res = await approve(changed);
      expect(res.status, JSON.stringify(changed)).toBe(400);
    }
  });

  it("카카오 PlayMCP는 미리 정한 번호·비밀값으로 잇고, 비밀값이 틀리면 출입증을 주지 않는다", async () => {
    const { app, server, consumer } = await setup();
    const callback = "https://playmcp.kakao.com/api/v1/applied-mcps/123/authorize/oauth:callback";
    const connectRequest = {
      clientId: "picake-playmcp",
      redirectUri: callback,
      responseType: "code",
      state: "kakao-1",
    };
    const auth = await loginAs(app, "consumer", consumer.id);
    const approve = (body: object) =>
      request(server)
        .post("/v1/consumer/ai-connections/approve")
        .set("Authorization", auth)
        .send(body);

    // 서버에 비밀값이 없으면 막는다
    delete process.env.AI_PLAYMCP_CLIENT_SECRET;
    expect((await approve(connectRequest)).status).toBe(400);

    process.env.AI_PLAYMCP_CLIENT_SECRET = "test-secret";
    try {
      const preview = await request(server)
        .post("/v1/consumer/ai-connections/preview")
        .set("Authorization", auth)
        .send(connectRequest);
      expect(preview.body.data).toEqual(
        expect.objectContaining({
          appName: "카카오 PlayMCP",
          company: "(주)카카오(한국)",
          purpose: expect.stringContaining("고객 문의 대응"),
          host: "playmcp.kakao.com",
        }),
      );
      // 다른 곳으로 돌려보내거나, 번호만 흉내 낸 것은 안 된다
      expect((await approve({ ...connectRequest, redirectUri: CLAUDE_CALLBACK })).status).toBe(400);

      const code = async () => {
        const res = await approve(connectRequest);
        return new URL(res.body.data.redirectUrl as string).searchParams.get("code")!;
      };
      const exchange = { grant_type: "authorization_code", redirect_uri: callback };
      const wrong = await askToken(app, "consumer", {
        ...exchange,
        code: await code(),
        client_id: "picake-playmcp",
        client_secret: "wrong",
      });
      expect(wrong.status).toBe(401);
      expect(wrong.body.error).toBe("invalid_client");

      // Basic 머리글로 보내도 받는다
      const basic = Buffer.from("picake-playmcp:test-secret").toString("base64");
      const ok = await request(server)
        .post("/v1/ai/consumer/oauth/token")
        .set("Authorization", `Basic ${basic}`)
        .type("form")
        .send({ ...exchange, code: await code() });
      expect(ok.status).toBe(200);
      const text = (await callTool(app, "consumer", ok.body.access_token, "list_my_bookings")).text;
      expect(text).toContain("예약 0건");

      const renewed = await askToken(app, "consumer", {
        grant_type: "refresh_token",
        refresh_token: ok.body.refresh_token,
        client_id: "picake-playmcp",
        client_secret: "test-secret",
      });
      expect(renewed.status).toBe(200);
      const noSecret = await askToken(app, "consumer", {
        grant_type: "refresh_token",
        refresh_token: renewed.body.refresh_token,
        client_id: "picake-playmcp",
      });
      expect(noSecret.body.error).toBe("invalid_client");
    } finally {
      delete process.env.AI_PLAYMCP_CLIENT_SECRET;
    }
  });

  it("이 컴퓨터의 프로그램은 포트가 달라도 받고, 화면에 주의를 보이게 알린다", async () => {
    const { app, server, consumer } = await setup();
    const { body } = await registerAi(app, "consumer", ["http://localhost/callback"]);
    const { connectRequest } = await startConnect(app, "consumer");
    const res = await request(server)
      .post("/v1/consumer/ai-connections/preview")
      .set("Authorization", await loginAs(app, "consumer", consumer.id))
      .send({
        ...connectRequest,
        clientId: body.client_id,
        redirectUri: "http://localhost:53682/callback",
      });
    expect(res.body.data).toMatchObject({
      company: null,
      isLocal: true,
      host: "localhost:53682",
    });
  });

  it("코드는 낸 AI만, 한 번만 바꿀 수 있고 또 쓰면 연결이 끊긴다", async () => {
    const { app, seller } = await setup();
    const first = await connectAi(app, "seller", seller.id);

    const again = await askToken(app, "seller", first.exchange);
    expect(again.status).toBe(400);
    expect(again.body.error).toBe("invalid_grant");
    expect((await callMcp(app, "seller", first.access, "tools/list")).status).toBe(401);

    // 코드를 가로챈 다른 쪽: 비밀값(code_verifier)을 모른다
    const stolen = await connectAi(app, "seller", seller.id);
    const { connectRequest, clientId } = await startConnect(app, "seller");
    const approved = await request(app.getHttpServer())
      .post("/v1/seller/ai-connections/approve")
      .set("Authorization", await loginAs(app, "seller", seller.id))
      .send(connectRequest);
    const code = new URL(approved.body.data.redirectUrl).searchParams.get("code")!;
    const res = await askToken(app, "seller", {
      ...stolen.exchange,
      code,
      client_id: clientId,
      code_verifier: "a".repeat(43),
    });
    expect(res.body.error).toBe("invalid_grant");
    expect((await askToken(app, "seller", { grant_type: "password" })).body.error).toBe(
      "unsupported_grant_type",
    );
  });

  it("갱신하면 새 출입증을 주고, 오래전에 쓴 갱신표가 또 오면 연결을 끊는다", async () => {
    const { app, prisma, consumer } = await setup();
    const { clientId, refresh } = await connectAi(app, "consumer", consumer.id);
    const renew = (token: string, client = clientId) =>
      askToken(app, "consumer", {
        grant_type: "refresh_token",
        refresh_token: token,
        client_id: client,
      });

    expect((await renew(refresh, "other")).body.error).toBe("invalid_grant");
    const renewed = await renew(refresh);
    expect(renewed.headers["cache-control"]).toBe("no-store");
    expect(renewed.body).toMatchObject({ token_type: "Bearer", expires_in: 3600 });
    const access = renewed.body.access_token as string;
    expect((await callMcp(app, "consumer", access, "tools/list")).status).toBe(200);
    // 응답을 놓친 AI가 바로 다시 묻는 것은 받아 준다
    expect((await renew(refresh)).status).toBe(200);

    await prisma.aiToken.update({
      where: { tokenHash: hashAiToken(refresh) },
      data: { usedAt: new Date(Date.now() - 5 * 60_000) },
    });
    expect((await renew(refresh)).body.error).toBe("invalid_grant");
    expect((await callMcp(app, "consumer", access, "tools/list")).status).toBe(401);
  });

  it("출입증은 그 MCP 주소에서만 통하고, 화면 로그인과 서로 바꿔 쓸 수 없다", async () => {
    const { app, server, seller, consumer } = await setup();
    const owner = await connectAi(app, "seller", seller.id);
    const customer = await connectAi(app, "consumer", consumer.id);

    expect((await callMcp(app, "consumer", owner.access, "tools/list")).status).toBe(401);
    expect((await callMcp(app, "seller", customer.access, "tools/list")).status).toBe(401);
    expect((await callMcp(app, "seller", owner.refresh, "tools/list")).status).toBe(401);
    const jwt = (await loginAs(app, "seller", seller.id)).replace("Bearer ", "");
    expect((await callMcp(app, "seller", jwt, "tools/list")).status).toBe(401);
    const rest = await request(server)
      .get("/v1/seller/ai-connections")
      .set("Authorization", `Bearer ${owner.access}`);
    expect(rest.status).toBe(401);
  });

  it("끊거나, 모든 기기에서 로그아웃하거나, 계정이 멈추면 바로 막힌다", async () => {
    const { app, server, prisma, seller, consumer } = await setup();
    const auth = await loginAs(app, "seller", seller.id);
    const status = async (audience: "seller" | "consumer", token: string) =>
      (await callMcp(app, audience, token, "tools/list")).status;

    const first = await connectAi(app, "seller", seller.id);
    const list = await request(server)
      .delete("/v1/seller/ai-connections/claude")
      .set("Authorization", auth);
    expect(list.body.data.connections).toEqual([]);
    expect(await status("seller", first.access)).toBe(401);

    const second = await connectAi(app, "seller", seller.id);
    await request(server).post("/v1/ai/seller/oauth/revoke").type("form").send({
      token: second.refresh,
    });
    expect(await status("seller", second.access)).toBe(401);

    const third = await connectAi(app, "consumer", consumer.id);
    await prisma.consumer.update({ where: { id: consumer.id }, data: { isActive: false } });
    expect(await status("consumer", third.access)).toBe(401);
    await prisma.consumer.update({ where: { id: consumer.id }, data: { isActive: true } });
    expect(await status("consumer", third.access)).toBe(200);
    await app.get(LoginSessionService).endAll("consumer", consumer.id);
    expect(await status("consumer", third.access)).toBe(401);
  });

  it("운영자 대신 입력(I-41)으로는 사장님 계정을 AI에 이을 수 없다", async () => {
    const app = getTestApp();
    const { actAs } = await setupActAs(app);
    const { auth } = await actAs();
    const { connectRequest } = await startConnect(app, "seller");
    const res = await request(app.getHttpServer())
      .post("/v1/seller/ai-connections/approve")
      .set("Authorization", auth)
      .send(connectRequest);
    expect(res.status).toBe(403);
    expect(res.body.data.message).toBe(AUTH_ERROR_MESSAGES.ACT_AS_ROUTE_BLOCKED);
  });
});
