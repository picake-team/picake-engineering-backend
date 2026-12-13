import { NAVER_SEARCH_TREND_API } from "@apps/backend/modules/search-trend/constants/search-trend.constants";

export type NaverSearchTrendRequestBody = {
  startDate: string;
  endDate: string;
  timeUnit: "date";
  keywordGroups: { groupName: string; keywords: string[] }[];
};

export type NaverSearchTrendPoint = { period: string; ratio: number };

export type NaverSearchTrendResult = {
  title: string;
  keywords?: string[];
  data: NaverSearchTrendPoint[];
};

export type NaverSearchTrendResponse = {
  startDate?: string;
  endDate?: string;
  timeUnit?: string;
  results: NaverSearchTrendResult[];
};

export type NaverApiHubCredentials = { keyId: string; key: string };

/** 검색어 트렌드 실패(키 값·요청 본문은 담지 않는다) */
export class NaverSearchTrendError extends Error {
  constructor(
    message: string,
    readonly httpStatus?: number,
    readonly providerError?: string,
  ) {
    super(message);
    this.name = "NaverSearchTrendError";
  }
}

/**
 * 오류 본문에서 코드·글을 뽑는다.
 * - 검색어 트렌드: `{ errMsg, errId }`
 * - API Gateway(키·권한·한도): `{ error: { errorCode, message } }`
 */
function extractProviderError(body: unknown): { code?: string; message?: string } {
  if (!body || typeof body !== "object") return {};
  const record = body as Record<string, unknown>;
  if (typeof record.errId === "string" || typeof record.errMsg === "string") {
    return {
      code: typeof record.errId === "string" ? record.errId : undefined,
      message: typeof record.errMsg === "string" ? record.errMsg : undefined,
    };
  }
  if (record.error && typeof record.error === "object") {
    const nested = record.error as Record<string, unknown>;
    return {
      code: nested.errorCode != null ? String(nested.errorCode) : undefined,
      message: typeof nested.message === "string" ? nested.message : undefined,
    };
  }
  return {};
}

function isSearchTrendResponse(body: unknown): body is NaverSearchTrendResponse {
  if (!body || typeof body !== "object") return false;
  const results = (body as Record<string, unknown>).results;
  return (
    Array.isArray(results) &&
    results.every(
      (result) =>
        result &&
        typeof result === "object" &&
        typeof (result as Record<string, unknown>).title === "string" &&
        Array.isArray((result as Record<string, unknown>).data),
    )
  );
}

/** 검색어 트렌드 한 번 부르기(다시 시도하지 않음) */
export async function fetchNaverSearchTrend(
  body: NaverSearchTrendRequestBody,
  credentials: NaverApiHubCredentials,
  timeoutMs: number,
): Promise<NaverSearchTrendResponse> {
  const response = await fetch(NAVER_SEARCH_TREND_API.URL, {
    method: "POST",
    headers: {
      [NAVER_SEARCH_TREND_API.KEY_ID_HEADER]: credentials.keyId,
      [NAVER_SEARCH_TREND_API.KEY_HEADER]: credentials.key,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });

  const text = await response.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }

  if (!response.ok) {
    const providerError = extractProviderError(json);
    throw new NaverSearchTrendError(
      `naver search-trend HTTP ${response.status}${providerError.code ? ` ${providerError.code}` : ""}${providerError.message ? `: ${providerError.message}` : ""}`,
      response.status,
      providerError.code,
    );
  }
  if (!isSearchTrendResponse(json)) {
    throw new NaverSearchTrendError("naver search-trend: unexpected response", response.status);
  }
  return json;
}
