import { BadRequestException, HttpException, Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { createMessageObject } from "@apps/backend/common/utils/message.util";
import { PrismaService } from "@apps/backend/infra/database/prisma.service";
import { AiTokenKind, type Prisma } from "@apps/backend/infra/database/prisma/generated/client";
import { AUDIENCE, TOKEN_TYPES } from "@apps/backend/modules/auth/constants/auth.constants";
import type { JwtVerifiedPayload } from "@apps/backend/modules/auth/types/auth.types";
import {
  AI_CONNECT_MESSAGES,
  AI_LAST_USED_STEP_MS,
  AI_REFRESH_RETRY_MS,
  AI_TOKEN_TTL_MS,
  LOCAL_AI_APP,
  aiAddresses,
  type AiAudience,
} from "@apps/backend/modules/ai-connect/constants/ai-connect.constants";
import type { AiConnectRequestDto } from "@apps/backend/modules/ai-connect/dto/ai-connect.dto";
import { AiClientService } from "@apps/backend/modules/ai-connect/services/ai-client.service";
import {
  aiAppCompany,
  aiAppName,
  aiAppPurpose,
} from "@apps/backend/modules/ai-connect/utils/ai-app.util";
import {
  endAiConnections,
  ownerOf,
} from "@apps/backend/modules/ai-connect/utils/ai-connection.util";
import {
  hashAiToken,
  matchesChallenge,
  newAiToken,
} from "@apps/backend/modules/ai-connect/utils/ai-token.util";
import { OAuthFailure } from "@apps/backend/modules/ai-connect/utils/oauth-error.util";

/** 출입증으로 들어온 AI: 누구의 계정으로, 어느 연결로 */
export interface AiCaller {
  connectionId: string;
  user: JwtVerifiedPayload;
}

const ACCOUNT = { select: { id: true, isActive: true } } as const;
const WITH_ACCOUNT = { connection: { include: { consumer: ACCOUNT, seller: ACCOUNT } } } as const;
type TokenRow = Prisma.AiTokenGetPayload<{ include: typeof WITH_ACCOUNT }>;

/**
 * AI 앱의 로그인 연결(OAuth 2.1, 공개 클라이언트 + PKCE). 기획 I-110.
 *
 * 1. AI가 우리 연결 화면(`/ai/connect`)을 연다 → 사람이 로그인하고 허락한다(`approve`) → 한 번만 쓰는 코드를 받아 AI로 돌아간다
 * 2. AI가 코드를 출입증으로 바꾼다(`exchange`). 출입증은 한 시간, 그 뒤에는 갱신표로 새로 받는다(표도 매번 새것)
 * 3. MCP 요청마다 출입증을 확인한다(`verify`). 끊거나 탈퇴하면 바로 막힌다
 *
 * 출입증은 MCP 주소에서만 통한다 — 화면이 쓰는 API(JWT)에는 쓸 수 없고, 그 반대도 마찬가지다.
 */
@Injectable()
export class AiOauthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly clients: AiClientService,
  ) {}

  /** AI가 로그인 방법을 알아내는 글(RFC 8414) */
  serverMetadata(audience: AiAudience) {
    const { issuer, connectPage, oauth } = aiAddresses(this.config, audience);
    return {
      issuer,
      authorization_endpoint: connectPage,
      token_endpoint: `${oauth}/token`,
      registration_endpoint: `${oauth}/register`,
      revocation_endpoint: `${oauth}/revoke`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none", "client_secret_basic", "client_secret_post"],
      revocation_endpoint_auth_methods_supported: ["none"],
      scopes_supported: [audience],
      client_id_metadata_document_supported: true,
      authorization_response_iss_parameter_supported: true,
    };
  }

  /** 이 MCP 주소에 들어오려면 어디서 로그인하는지(RFC 9728) */
  resourceMetadata(audience: AiAudience) {
    const { issuer, mcp } = aiAddresses(this.config, audience);
    return {
      resource: mcp,
      authorization_servers: [issuer],
      scopes_supported: [audience],
      bearer_methods_supported: ["header"],
      resource_name: audience === AUDIENCE.SELLER ? "픽케이크 사장님" : "픽케이크",
    };
  }

  /** 연결 화면이 허락을 받기 전에: 어느 AI인지, 취소하면 어디로 가는지 */
  async preview(audience: AiAudience, request: AiConnectRequestDto) {
    const app = await this.check(audience, request);
    return {
      appName: aiAppName(app),
      company: aiAppCompany(app),
      purpose: aiAppPurpose(app),
      host: new URL(request.redirectUri).host,
      isLocal: app === LOCAL_AI_APP,
      cancelUrl: this.redirect(audience, request, { error: "access_denied" }),
    };
  }

  /** 허락: 한 번만 쓰는 코드를 만들어 AI로 돌아갈 주소를 준다 */
  async approve(audience: AiAudience, accountId: string, request: AiConnectRequestDto) {
    const app = await this.check(audience, request);
    const code = newAiToken();
    await this.prisma.aiConnection.create({
      data: {
        ...ownerOf(audience, accountId),
        app,
        clientId: request.clientId,
        redirectUri: request.redirectUri,
        // 비밀값을 미리 정해 둔 AI가 PKCE를 보내지 않았으면 빈 값(그때는 비밀값으로 확인한다)
        codeChallenge: request.codeChallenge ?? "",
        tokens: {
          create: {
            tokenHash: hashAiToken(code),
            kind: AiTokenKind.CODE,
            expiresAt: new Date(Date.now() + AI_TOKEN_TTL_MS.CODE),
          },
        },
      },
    });
    return { redirectUrl: this.redirect(audience, request, { code }) };
  }

  /**
   * 코드나 갱신표를 새 출입증으로 바꾼다(RFC 6749 4.1.3·6).
   * 비밀값을 미리 정해 둔 AI는 비밀값(Basic 머리글이나 client_secret)이 맞아야 한다
   */
  async exchange(audience: AiAudience, form: Record<string, unknown>, authorization?: string) {
    const field = (name: string) => {
      const value = form[name];
      return typeof value === "string" && value ? value : null;
    };
    const basic = readBasicAuth(authorization);
    const clientId = basic?.clientId ?? field("client_id");
    const isPreset = this.clients.isPreset(clientId);
    if (isPreset && !this.clients.checkSecret(clientId!, basic?.secret ?? field("client_secret"))) {
      throw new OAuthFailure("invalid_client", "Client authentication failed", 401);
    }
    const resource = field("resource");
    if (resource && !this.isOurs(audience, resource)) {
      throw new OAuthFailure("invalid_target", "Unknown resource");
    }
    const grant = field("grant_type");
    if (grant === "authorization_code") {
      const [code, verifier] = [field("code"), field("code_verifier")];
      if (!code || (!verifier && !isPreset)) {
        throw new OAuthFailure("invalid_request", "code and code_verifier are required");
      }
      const row = await this.take(audience, code, AiTokenKind.CODE, clientId);
      const { redirectUri, codeChallenge } = row.connection;
      const givenRedirect = field("redirect_uri");
      const isProven = codeChallenge
        ? !!verifier && matchesChallenge(verifier, codeChallenge)
        : isPreset;
      if (!isProven || (givenRedirect && givenRedirect !== redirectUri)) {
        throw new OAuthFailure("invalid_grant", "The code does not match this client");
      }
      await this.prisma.aiConnection.update({
        where: { id: row.connectionId },
        data: { connectedAt: new Date() },
      });
      return this.issue(audience, row.connectionId);
    }
    if (grant === "refresh_token") {
      const token = field("refresh_token");
      if (!token) throw new OAuthFailure("invalid_request", "refresh_token is required");
      const row = await this.take(audience, token, AiTokenKind.REFRESH, clientId);
      return this.issue(audience, row.connectionId);
    }
    throw new OAuthFailure("unsupported_grant_type", "Use authorization_code or refresh_token");
  }

  /** AI가 연결을 지울 때(RFC 7009). 없는 출입증이어도 조용히 끝낸다 */
  async revoke(audience: AiAudience, token: unknown): Promise<void> {
    if (typeof token !== "string") return;
    const row = await this.find(audience, token);
    if (row) await this.end({ id: row.connectionId });
  }

  /** MCP 요청에 붙은 출입증 확인. 쓸 수 없으면 null */
  async verify(audience: AiAudience, token: string | undefined): Promise<AiCaller | null> {
    const row = token ? await this.find(audience, token) : null;
    if (row?.kind !== AiTokenKind.ACCESS || !isAlive(row)) return null;
    const { id, consumer, seller, lastUsedAt } = row.connection;
    const now = Date.now();
    if (!lastUsedAt || now - lastUsedAt.getTime() > AI_LAST_USED_STEP_MS) {
      await this.prisma.aiConnection.update({
        where: { id },
        data: { lastUsedAt: new Date(now) },
      });
    }
    return {
      connectionId: id,
      user: { sub: (seller ?? consumer)!.id, aud: audience, type: TOKEN_TYPES.ACCESS },
    };
  }

  /** 연결 끊기: 출입증을 지워 바로 막는다 */
  async end(where: Prisma.AiConnectionWhereInput): Promise<void> {
    await this.prisma.$transaction((tx) => endAiConnections(tx, where));
  }

  private async check(audience: AiAudience, request: AiConnectRequestDto): Promise<string> {
    const hasPkce = request.codeChallenge
      ? request.codeChallengeMethod === "S256"
      : this.clients.isPreset(request.clientId);
    if (
      request.responseType !== "code" ||
      !hasPkce ||
      (request.resource && !this.isOurs(audience, request.resource))
    ) {
      throw new BadRequestException(AI_CONNECT_MESSAGES.BAD_REQUEST);
    }
    try {
      return await this.clients.identify(request.clientId, request.redirectUri);
    } catch (error) {
      // 화면에서 사람이 보는 글이라 우리 오류 모양으로
      if (!(error instanceof OAuthFailure)) throw error;
      throw new HttpException(createMessageObject(error.description), error.status);
    }
  }

  private isOurs(audience: AiAudience, resource: string): boolean {
    return resource.replace(/\/$/, "") === aiAddresses(this.config, audience).mcp;
  }

  /** AI로 돌아갈 주소. 보낸 값(state)과 우리 이름(iss)을 늘 붙인다(RFC 9207) */
  private redirect(
    audience: AiAudience,
    { redirectUri, state }: AiConnectRequestDto,
    result: Record<string, string>,
  ): string {
    const url = new URL(redirectUri);
    const params = {
      ...result,
      ...(state && { state }),
      iss: aiAddresses(this.config, audience).issuer,
    };
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    return url.href;
  }

  /** 한 번만 쓰는 표(코드·갱신표)를 쓴다. 이미 쓴 것이 또 오면 새어 나간 것으로 보고 연결을 끊는다 */
  private async take(
    audience: AiAudience,
    token: string,
    kind: AiTokenKind,
    clientId: string | null,
  ): Promise<TokenRow> {
    const row = await this.find(audience, token);
    if (row?.kind !== kind || row.connection.clientId !== clientId || !isAlive(row)) {
      throw new OAuthFailure("invalid_grant", "The code or token is invalid or expired");
    }
    const { count } = await this.prisma.aiToken.updateMany({
      where: { tokenHash: row.tokenHash, usedAt: null },
      data: { usedAt: new Date() },
    });
    if (count === 1) return row;
    // 바로 앞 응답을 놓친 AI가 같은 갱신표로 다시 묻는 것은 받아 준다(두 요청이 겹친 때는 usedAt을 방금 적었다)
    const isRetry =
      kind === AiTokenKind.REFRESH &&
      (!row.usedAt || Date.now() - row.usedAt.getTime() <= AI_REFRESH_RETRY_MS);
    if (isRetry) return row;
    await this.end({ id: row.connectionId });
    throw new OAuthFailure("invalid_grant", "The code or token was already used");
  }

  private async issue(audience: AiAudience, connectionId: string) {
    const [access, refresh] = [newAiToken(), newAiToken()];
    const now = Date.now();
    await this.prisma.aiToken.createMany({
      data: [
        {
          tokenHash: hashAiToken(access),
          connectionId,
          kind: AiTokenKind.ACCESS,
          expiresAt: new Date(now + AI_TOKEN_TTL_MS.ACCESS),
        },
        {
          tokenHash: hashAiToken(refresh),
          connectionId,
          kind: AiTokenKind.REFRESH,
          expiresAt: new Date(now + AI_TOKEN_TTL_MS.REFRESH),
        },
      ],
    });
    return {
      access_token: access,
      token_type: "Bearer",
      expires_in: AI_TOKEN_TTL_MS.ACCESS / 1000,
      refresh_token: refresh,
      scope: audience,
    };
  }

  private async find(audience: AiAudience, token: string): Promise<TokenRow | null> {
    const row = await this.prisma.aiToken.findUnique({
      where: { tokenHash: hashAiToken(token) },
      include: WITH_ACCOUNT,
    });
    const owner = audience === AUDIENCE.SELLER ? row?.connection.seller : row?.connection.consumer;
    return owner ? row : null;
  }
}

/** `Authorization: Basic …`의 번호·비밀값(RFC 6749 2.3.1: 각각 폼 방식으로 인코딩한 뒤 base64) */
function readBasicAuth(header: string | undefined): { clientId: string; secret: string } | null {
  const match = header?.match(/^Basic\s+([A-Za-z0-9+/=]+)$/i);
  if (!match) return null;
  const decoded = Buffer.from(match[1], "base64").toString();
  const colon = decoded.indexOf(":");
  if (colon < 1) return null;
  const decode = (value: string) => {
    try {
      return decodeURIComponent(value.replace(/\+/g, " "));
    } catch {
      return value;
    }
  };
  return { clientId: decode(decoded.slice(0, colon)), secret: decode(decoded.slice(colon + 1)) };
}

function isAlive({ expiresAt, connection }: TokenRow): boolean {
  const owner = connection.seller ?? connection.consumer;
  return expiresAt.getTime() > Date.now() && !connection.revokedAt && !!owner?.isActive;
}
