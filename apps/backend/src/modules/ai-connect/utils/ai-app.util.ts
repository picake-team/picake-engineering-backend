import { createHmac, timingSafeEqual } from "node:crypto";
import {
  AI_APPS,
  LOCAL_AI_APP,
} from "@apps/backend/modules/ai-connect/constants/ai-connect.constants";

/** 이 컴퓨터 안으로 돌아오는 주소(RFC 8252) */
const LOOPBACK = /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d{1,5})?(?=\/|\?|$)/;

/** 이 컴퓨터의 프로그램은 켤 때마다 포트가 달라 포트는 빼고 견준다(RFC 8252 7.3) */
const withoutLocalPort = (uri: string) => uri.replace(LOOPBACK, "http://$1");

/** 코드를 돌려보낼 주소로 알아낸 AI. 받지 않는 곳이면 null */
export function aiAppOf(redirectUri: string): string | null {
  if (!URL.canParse(redirectUri)) return null;
  const known = AI_APPS.find((app) => app.redirect.test(redirectUri));
  if (known) return known.key;
  return LOOPBACK.test(redirectUri) && !redirectUri.includes("#") ? LOCAL_AI_APP : null;
}

export const aiAppName = (key: string): string =>
  AI_APPS.find((app) => app.key === key)?.name ?? "이 컴퓨터의 프로그램";

/** 만든 회사. 이 컴퓨터의 프로그램은 누가 만들었는지 알 수 없어 null */
export const aiAppCompany = (key: string): string | null =>
  AI_APPS.find((app) => app.key === key)?.company ?? null;

/** 허락 화면의 "목적"을 따로 정한 AI면 그 글 */
export const aiAppPurpose = (key: string): string | undefined =>
  AI_APPS.find((app) => app.key === key)?.purpose;

/** AI가 등록한 주소들 가운데 이번에 쓴 주소가 있는지 */
export const hasRedirect = (registered: readonly string[], redirectUri: string): boolean =>
  registered.some((uri) => withoutLocalPort(uri) === withoutLocalPort(redirectUri));

/** 자기소개 글을 읽으러 가도 되는 주소인지(우리 서버가 아무 주소나 열지 않게) */
export function isKnownClientDocument(clientId: string): boolean {
  if (!URL.canParse(clientId)) return false;
  const url = new URL(clientId);
  return (
    url.protocol === "https:" &&
    url.port === "" &&
    url.username === "" &&
    url.pathname.length > 1 &&
    url.href === clientId &&
    AI_APPS.some((app) => app.clientIdHosts.includes(url.hostname))
  );
}

/**
 * 자기소개 글이 없는 AI의 등록(Dynamic Client Registration)은 표에 쌓지 않고, 돌려보낼 주소를 담아 서명한 번호를 준다.
 * 누가 등록을 수없이 불러도 남는 것이 없고, 번호를 꾸며 내거나 주소를 바꿔 넣을 수 없다
 */
const REGISTERED = "picake.";
const sign = (body: string, secret: string) =>
  createHmac("sha256", secret).update(`ai-client:${body}`).digest("base64url");

export function signClientId(redirectUris: readonly string[], secret: string): string {
  const body = Buffer.from(JSON.stringify(redirectUris)).toString("base64url");
  return `${REGISTERED}${body}.${sign(body, secret)}`;
}

/** 우리가 서명해 준 번호면 등록한 주소들, 아니면 null */
export function readClientId(clientId: string, secret: string): string[] | null {
  if (!clientId.startsWith(REGISTERED)) return null;
  const [body, signature = ""] = clientId.slice(REGISTERED.length).split(".");
  const expected = Buffer.from(sign(body, secret));
  const given = Buffer.from(signature);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  return JSON.parse(Buffer.from(body, "base64url").toString()) as string[];
}
