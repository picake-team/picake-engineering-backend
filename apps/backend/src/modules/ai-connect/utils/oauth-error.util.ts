/** AI 앱에 주는 로그인 연결 오류(RFC 6749 5.2). 사람이 아니라 프로그램이 읽는다 */
export class OAuthFailure extends Error {
  constructor(
    readonly code:
      | "invalid_request"
      | "invalid_client"
      | "invalid_grant"
      | "unsupported_grant_type"
      | "invalid_target"
      | "invalid_redirect_uri"
      | "temporarily_unavailable",
    readonly description: string,
    readonly status = 400,
  ) {
    super(`${code}: ${description}`);
  }
}
