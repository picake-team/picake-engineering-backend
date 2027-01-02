import { createHash, timingSafeEqual } from "node:crypto";
import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { OpsAlertService } from "@apps/backend/modules/ops-alert/ops-alert.service";
import {
  AI_CONNECT_MESSAGES,
  AI_REGISTERED_CLIENTS,
} from "@apps/backend/modules/ai-connect/constants/ai-connect.constants";
import {
  aiAppOf,
  hasRedirect,
  isKnownClientDocument,
  readClientId,
  signClientId,
} from "@apps/backend/modules/ai-connect/utils/ai-app.util";
import { OAuthFailure } from "@apps/backend/modules/ai-connect/utils/oauth-error.util";

const DOCUMENT_TIMEOUT_MS = 5_000;
const DOCUMENT_MAX_BYTES = 64 * 1024;
const DOCUMENT_CACHE_MS = 60 * 60_000;
const MAX_REDIRECTS = 10;
/** 막은 곳 알림: 같은 곳은 하루 한 번, 모두 합쳐 하루 5번까지 */
const ALERT_WINDOW_MS = 24 * 60 * 60_000;
const ALERT_MAX = 5;

/** AI 앱 확인: 번호(client_id)와 돌려보낼 주소가 아는 AI의 것인지 */
@Injectable()
export class AiClientService {
  private readonly documents = new Map<string, { redirectUris: string[]; until: number }>();
  private readonly alerted = new Map<string, number>();

  constructor(
    private readonly config: ConfigService,
    private readonly opsAlert: OpsAlertService,
  ) {}

  /** 아는 AI면 그 이름(`AI_APPS`의 key). 아니면 OAuthFailure */
  async identify(clientId: string, redirectUri: string): Promise<string> {
    const preset = this.preset(clientId);
    if (preset) {
      if (aiAppOf(redirectUri) !== preset.app || !this.config.get<string>(preset.secretEnv)) {
        throw new OAuthFailure("invalid_redirect_uri", AI_CONNECT_MESSAGES.BAD_REQUEST);
      }
      return preset.app;
    }
    const app = aiAppOf(redirectUri);
    if (!app) {
      this.alertRefused(redirectUri);
      throw new OAuthFailure("invalid_redirect_uri", AI_CONNECT_MESSAGES.UNKNOWN_APP);
    }
    const registered = readClientId(clientId, this.secret) ?? (await this.readDocument(clientId));
    if (!hasRedirect(registered, redirectUri)) {
      throw new OAuthFailure("invalid_redirect_uri", AI_CONNECT_MESSAGES.BAD_REQUEST);
    }
    return app;
  }

  /** 자기소개 글이 없는 AI가 스스로 등록한다(RFC 7591). 비밀값은 주지 않는다(PKCE로 지킨다) */
  register(body: unknown) {
    const { redirect_uris: uris, client_name: name } = (body ?? {}) as Record<string, unknown>;
    if (!Array.isArray(uris) || uris.length === 0 || uris.length > MAX_REDIRECTS) {
      throw new OAuthFailure("invalid_redirect_uri", "redirect_uris is required");
    }
    for (const uri of uris) {
      if (typeof uri === "string" && uri.length <= 1000 && aiAppOf(uri)) continue;
      this.alertRefused(uri);
      throw new OAuthFailure("invalid_redirect_uri", "This redirect URI is not accepted");
    }
    const clientId = signClientId(uris as string[], this.secret);
    if (clientId.length > 2000) {
      throw new OAuthFailure("invalid_redirect_uri", "Too many redirect URIs");
    }
    return {
      client_id: clientId,
      client_id_issued_at: Math.floor(Date.now() / 1000),
      ...(typeof name === "string" && { client_name: name.slice(0, 200) }),
      redirect_uris: uris as string[],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    };
  }

  /** 번호·비밀값을 미리 정해 둔 AI인지(AI_REGISTERED_CLIENTS) */
  isPreset(clientId: string | null | undefined): boolean {
    return !!this.preset(clientId);
  }

  /** 미리 정해 둔 AI가 보낸 비밀값이 맞는지 */
  checkSecret(clientId: string, secret: string | null): boolean {
    const expected = this.config.get<string>(this.preset(clientId)?.secretEnv ?? "");
    if (!expected || !secret) return false;
    const digest = (value: string) => createHash("sha256").update(value).digest();
    return timingSafeEqual(digest(secret), digest(expected));
  }

  private preset(clientId: string | null | undefined) {
    return AI_REGISTERED_CLIENTS.find((client) => client.clientId === clientId);
  }

  private get secret(): string {
    return this.config.getOrThrow<string>("JWT_SECRET");
  }

  /** AI가 자기 주소에 둔 소개 글(Client ID Metadata Document)에서 돌려보낼 주소들을 읽는다 */
  private async readDocument(clientId: string): Promise<string[]> {
    if (!isKnownClientDocument(clientId)) {
      throw new OAuthFailure("invalid_client", AI_CONNECT_MESSAGES.BAD_REQUEST);
    }
    const cached = this.documents.get(clientId);
    if (cached && cached.until > Date.now()) return cached.redirectUris;
    try {
      const response = await fetch(clientId, {
        headers: { Accept: "application/json" },
        redirect: "error",
        signal: AbortSignal.timeout(DOCUMENT_TIMEOUT_MS),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const text = await response.text();
      if (text.length > DOCUMENT_MAX_BYTES) throw new Error("too large");
      const document = JSON.parse(text) as { client_id?: unknown; redirect_uris?: unknown };
      if (document.client_id !== clientId || !Array.isArray(document.redirect_uris)) {
        throw new Error("client_id mismatch");
      }
      const redirectUris = document.redirect_uris.filter((uri) => typeof uri === "string");
      // 아는 주소만 받으므로 쌓이는 수가 적지만, 주소 뒤를 바꿔 가며 부르면 늘 수 있어 비운다
      if (this.documents.size > 100) this.documents.clear();
      this.documents.set(clientId, { redirectUris, until: Date.now() + DOCUMENT_CACHE_MS });
      return redirectUris;
    } catch {
      throw new OAuthFailure("temporarily_unavailable", AI_CONNECT_MESSAGES.APP_NOT_READY, 503);
    }
  }

  /** 모르는 AI가 연결하려 하면 운영자에게 알린다 — 진짜 AI면 `AI_APPS`에 더한다 */
  private alertRefused(redirectUri: unknown): void {
    if (typeof redirectUri !== "string" || !URL.canParse(redirectUri)) return;
    const url = new URL(redirectUri);
    const host = (url.hostname || url.protocol).slice(0, 100);
    const now = Date.now();
    for (const [key, at] of this.alerted) {
      if (now - at > ALERT_WINDOW_MS) this.alerted.delete(key);
    }
    if (this.alerted.has(host) || this.alerted.size >= ALERT_MAX) return;
    this.alerted.set(host, now);
    void this.opsAlert.notifyAiRefused(host);
  }
}
