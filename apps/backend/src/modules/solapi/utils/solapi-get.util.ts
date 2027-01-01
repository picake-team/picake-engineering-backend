import { createHmac, randomBytes } from "node:crypto";

const SOLAPI_API = "https://api.solapi.com";
const REQUEST_TIMEOUT_MS = 10_000;

/**
 * 솔라피에서 값을 읽는다(GET). SDK는 응답의 모든 칸을 따져 하나만 달라도 실패하므로, 한두 값만 볼 때는 이것을 쓴다.
 * 실패하면 솔라피가 준 errorCode·errorMessage를 붙여 던진다.
 */
export async function solapiGet<T>(path: string, apiKey: string, apiSecret: string): Promise<T> {
  const date = new Date().toISOString();
  const salt = randomBytes(16).toString("hex");
  const signature = createHmac("sha256", apiSecret)
    .update(date + salt)
    .digest("hex");
  const res = await fetch(`${SOLAPI_API}${path}`, {
    headers: {
      Authorization: `HMAC-SHA256 apiKey=${apiKey}, date=${date}, salt=${salt}, signature=${signature}`,
    },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const body = (await res.json().catch(() => ({}))) as T & {
    errorCode?: string;
    errorMessage?: string;
  };
  if (!res.ok) {
    throw Object.assign(new Error(`솔라피 ${path} HTTP ${res.status}`), {
      errorCode: body.errorCode ?? `HTTP ${res.status}`,
      errorMessage: body.errorMessage ?? "",
    });
  }
  return body;
}
