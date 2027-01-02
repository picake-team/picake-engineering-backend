import type { ConfigService } from "@nestjs/config";
import { API_PREFIX } from "@apps/backend/common/constants/app.constants";
import { NODE_ENV } from "@apps/backend/common/constants/environment.constants";
import { AUDIENCE } from "@apps/backend/modules/auth/constants/auth.constants";

/**
 * AI 연결(기획 I-110): 손님·사장님이 쓰는 AI 앱이 로그인한 사람의 계정으로 일하게 하는 것.
 * 로그인 연결은 OAuth 2.1(MCP 2026-07-28 Authorization), 일하는 도구는 MCP.
 */
export type AiAudience = typeof AUDIENCE.CONSUMER | typeof AUDIENCE.SELLER;
export const AI_AUDIENCES: readonly AiAudience[] = [AUDIENCE.CONSUMER, AUDIENCE.SELLER];

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;

export const AI_TOKEN_TTL_MS = {
  /** 허락한 뒤 AI가 출입증으로 바꿀 때까지 */
  CODE: 5 * MINUTE_MS,
  ACCESS: 60 * MINUTE_MS,
  /** 이만큼 쓰지 않으면 다시 연결해야 한다(쓸 때마다 새로 늘어남) */
  REFRESH: 90 * DAY_MS,
} as const;

/** 새 출입증을 받다 응답을 놓친 AI가 같은 표로 다시 물어도 되는 시간. 지난 뒤 또 오면 새어 나간 것으로 보고 끊는다 */
export const AI_REFRESH_RETRY_MS = MINUTE_MS;

/** "마지막 사용" 시각은 이 간격으로만 고친다 */
export const AI_LAST_USED_STEP_MS = 5 * MINUTE_MS;

/** 한 사람이 1분에 할 수 있는 만큼(AI를 여러 개 이어도 함께 센다): 모든 요청, 그 가운데 도구, 그 가운데 쓰기 */
export const AI_LIMIT_PER_MINUTE = { REQUEST: 120, TOOL: 60, WRITE: 20 } as const;

/** 바깥에서 보이는 주소들. AI에 붙여 넣는 주소는 화면과 같은 도메인의 /mcp다(웹이 서버로 넘긴다) */
export function aiAddresses(config: ConfigService, audience: AiAudience) {
  const nodeEnv = config.get<string>("NODE_ENV");
  const site = config.get<string>(
    audience === AUDIENCE.SELLER ? "PUBLIC_SELLER_DOMAIN" : "PUBLIC_USER_DOMAIN",
  )!;
  const server =
    nodeEnv === NODE_ENV.PRODUCTION
      ? "https://api.picakes.com"
      : nodeEnv === NODE_ENV.STAGING
        ? "https://api-staging.picakes.com"
        : `http://localhost:${config.get("PORT")}`;
  return {
    issuer: site,
    mcp: `${site}/mcp`,
    connectPage: `${site}/ai/connect`,
    oauth: `${server}${API_PREFIX}/ai/${audience}/oauth`,
    resourceMetadata: `${site}/.well-known/oauth-protected-resource/mcp`,
  };
}

/** 손님 화면 주소 */
export const userPage = (config: ConfigService, path: string): string =>
  `${config.get("PUBLIC_USER_DOMAIN")}${path}`;

/** 이 컴퓨터에 깔린 프로그램(Claude Code·Codex 등) */
export const LOCAL_AI_APP = "local";

/**
 * 연결을 받는 AI 앱. 코드를 돌려보낼 주소로 알아본다.
 * 여기에 없는 곳은 막고 운영자에게 알린다 — 아무 곳이나 받으면 가짜 앱이 허락을 받아 계정을 쓸 수 있다
 */
export const AI_APPS: readonly {
  key: string;
  name: string;
  /** 만든 회사(나라, 개인정보 연락처). 허락 화면에 "받는 곳"으로 보인다 */
  company: string;
  /** 허락 화면의 "목적". 없으면 "내가 {name}에 부탁한 일" */
  purpose?: string;
  redirect: RegExp;
  /** 자기소개 글(Client ID Metadata Document)을 두는 곳. 이 주소만 읽으러 간다 */
  clientIdHosts: readonly string[];
}[] = [
  {
    key: "claude",
    name: "Claude",
    company: "Anthropic, PBC(미국, privacy@anthropic.com)",
    redirect: /^https:\/\/claude\.(ai|com)\/api\/mcp\/auth_callback$/,
    clientIdHosts: ["claude.ai", "claude.com"],
  },
  {
    key: "chatgpt",
    name: "ChatGPT",
    company: "OpenAI OpCo, LLC(미국, dpo@openai.com)",
    redirect:
      /^https:\/\/chatgpt\.com\/(connector_platform_oauth_redirect|connector\/oauth\/[\w-]+)$/,
    clientIdHosts: ["chatgpt.com"],
  },
  {
    key: "perplexity",
    name: "Perplexity",
    company: "Perplexity AI, Inc.(미국, privacy@perplexity.ai)",
    redirect: /^https:\/\/(www|enterprise)\.perplexity\.ai\/rest\/connections\/oauth_callback$/,
    clientIdHosts: ["www.perplexity.ai"],
  },
  {
    // 카카오 PlayMCP: 스스로 등록하지 않고 콘솔에 번호·비밀값을 적는다(AI_REGISTERED_CLIENTS). 국내 회사라 국외 이전이 아니다
    key: "playmcp",
    name: "카카오 PlayMCP",
    company: "(주)카카오(한국)",
    // 카카오가 권하는 동의 문구(PlayMCP 서버 개발가이드 "OAuth 인증")의 목적
    purpose:
      "카카오 PlayMCP 연동과 관리, 내가 부탁한 일의 호출과 응답 처리, 서비스 품질 개선, 고객 문의 대응",
    redirect:
      /^https:\/\/playmcp\.kakao\.com\/api\/v1\/applied-mcps\/[\w-]{1,64}\/authorize\/oauth:callback$/,
    clientIdHosts: [],
  },
];

/**
 * 번호·비밀값을 우리가 미리 정해 AI 회사 콘솔에 적어 두는 곳(비밀 클라이언트, RFC 6749 2.3.1).
 * 비밀값은 서버 환경 변수에만 둔다(없으면 이 연결은 막힌다). 비밀값으로 확인하므로 PKCE는 보내면 확인하고 없어도 받는다
 */
export const AI_REGISTERED_CLIENTS: readonly {
  clientId: string;
  app: string;
  secretEnv: string;
}[] = [{ clientId: "picake-playmcp", app: "playmcp", secretEnv: "AI_PLAYMCP_CLIENT_SECRET" }];

export const AI_CONNECT_MESSAGES = {
  UNKNOWN_APP: "픽케이크에 연결할 수 없는 AI예요.",
  BAD_REQUEST: "연결 요청이 올바르지 않아요. AI 앱에서 다시 연결해 주세요.",
  APP_NOT_READY: "AI 앱을 확인하지 못했어요. 잠시 뒤 다시 연결해 주세요.",
  TOO_MANY_CALLS: "한꺼번에 너무 많이 했어요. 1분쯤 뒤에 이어서 해 주세요.",
} as const;
