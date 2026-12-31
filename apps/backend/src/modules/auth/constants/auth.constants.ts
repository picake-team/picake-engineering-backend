/**
 * 인증 관련 에러 메시지 상수
 */
export const AUTH_ERROR_MESSAGES = {
  USER_ID_INVALID_FORMAT: "아이디는 4-20자의 영문, 숫자, 언더스코어만 사용할 수 있어요.",
  PASSWORD_INVALID_FORMAT:
    "비밀번호는 8자 이상의 영문 대소문자, 숫자, 특수문자(@$!%*?&)를 포함해야 합니다.",
  PHONE_INVALID_FORMAT: "올바른 휴대폰 번호가 아니에요. (예: 010-1234-5678)",
  PHONE_ALREADY_EXISTS: "이미 사용 중인 휴대폰 번호예요.",
  PHONE_VERIFICATION_REQUIRED: "휴대폰 인증이 필요합니다.",
  PHONE_VERIFICATION_CODE_GENERATION_FAILED:
    "인증번호를 만들지 못했어요. 잠시 후 다시 시도해 주세요.",
  PHONE_VERIFICATION_FAILED: "인증번호가 올바르지 않아요.",
  PHONE_VERIFICATION_SEND_FAILED: "인증번호를 보내지 못했어요. 잠시 후 다시 시도해 주세요.",
  VERIFICATION_CODE_INVALID_FORMAT: "인증번호는 6자리 숫자예요.",
  ACCOUNT_NOT_FOUND_BY_PHONE: "해당 휴대폰 번호로 등록된 계정이 없어요.",
  GOOGLE_REGISTER_FAILED: "구글 로그인 회원가입에 실패했어요.",
  PROFILE_UPDATE_NO_FIELDS:
    "변경할 정보가 없습니다. name, nickname, profileImageUrl 중 하나 이상을 보내주세요.",
  USER_NOT_FOUND: "사용자를 찾을 수 없어요.",
  PHONE_VERIFICATION_EXPIRED: "인증번호가 만료됐어요.",
  PROFILE_IMAGE_URL_INVALID: "프로필 사진은 업로드한 사진만 넣을 수 있어요.",
  PHONE_VERIFICATION_RESEND_TOO_SOON: "인증번호는 30초 뒤에 다시 받을 수 있어요.",
  PHONE_VERIFICATION_DAILY_LIMIT:
    "오늘은 이 번호로 인증번호를 더 받을 수 없어요. 내일 다시 받아 주세요.",
  PHONE_VERIFICATION_SERVER_BUSY: "지금은 인증번호를 보낼 수 없어요. 잠시 뒤 다시 받아 주세요.",
  PHONE_VERIFICATION_TOO_MANY_ATTEMPTS: "인증번호를 여러 번 틀렸어요. 인증번호를 다시 받아 주세요.",
  PHONE_GOOGLE_ACCOUNT_EXISTS: "해당 휴대폰 번호로 이미 등록된 구글 계정이 있어요.",
  GOOGLE_ID_ALREADY_EXISTS: "이미 사용 중인 구글 계정이에요.",
  /** 소셜 로그인 공급자와 주고받기에 실패(코드 만료·키·네트워크). 화면에 그대로 보인다 — 전에는 "○○ OAuth 토큰 교환 실패"였다(12-23).
   *  웹은 이 글로 비교하지 않는다 */
  GOOGLE_OAUTH_TOKEN_EXCHANGE_FAILED: "구글 로그인을 마치지 못했어요. 다시 로그인해 주세요.",
  PHONE_KAKAO_ACCOUNT_EXISTS: "해당 휴대폰 번호로 이미 등록된 카카오 계정이 있어요.",
  KAKAO_ID_ALREADY_EXISTS: "이미 사용 중인 카카오 계정이에요.",
  KAKAO_OAUTH_TOKEN_EXCHANGE_FAILED: "카카오 로그인을 마치지 못했어요. 다시 로그인해 주세요.",
  PHONE_APPLE_ACCOUNT_EXISTS: "해당 휴대폰 번호로 이미 등록된 애플 계정이 있어요.",
  APPLE_ID_ALREADY_EXISTS: "이미 사용 중인 애플 계정이에요.",
  APPLE_OAUTH_TOKEN_EXCHANGE_FAILED: "애플 로그인을 마치지 못했어요. 다시 로그인해 주세요.",
  PHONE_NAVER_ACCOUNT_EXISTS: "해당 휴대폰 번호로 이미 등록된 네이버 계정이 있어요.",
  NAVER_ID_ALREADY_EXISTS: "이미 사용 중인 네이버 계정이에요.",
  NAVER_OAUTH_TOKEN_EXCHANGE_FAILED: "네이버 로그인을 마치지 못했어요. 다시 로그인해 주세요.",
  /** 소셜 회원가입 가입표(registerToken)가 없거나 만료·변조·다른 용도일 때 (400 — 401은 액세스·리프레시 토큰 전용) */
  REGISTER_TICKET_INVALID: "가입 시간이 지났어요. 다시 로그인해 주세요.",
  /** 앱스토어/플레이스토어 심사용 로그인 — 코드 불일치 또는 미설정(비활성화) */
  REVIEW_LOGIN_INVALID_CODE: "심사용 로그인 코드가 올바르지 않아요.",
  THROTTLE_LIMIT_EXCEEDED: "ThrottlerException: Too Many Requests",
  USERNAME_ALREADY_EXISTS: "이미 사용 중인 아이디예요.",
  ADMIN_LOGIN_INVALID_CREDENTIALS: "아이디 또는 비밀번호가 올바르지 않아요.",
  ADMIN_REGISTRATION_PENDING: "가입 승인 대기 중이에요. 관리자의 승인 후 로그인할 수 있어요.",
  ADMIN_REGISTRATION_REJECTED: "가입이 거절된 계정입니다. 관리자에게 문의해주세요.",
  ADMIN_NOT_APPROVED: "승인되지 않은 계정이에요.",
  ADMIN_TOTP_PENDING_TOKEN_INVALID: "유효하지 않은 임시 토큰입니다. 다시 로그인해주세요.",
  ADMIN_ACCOUNT_INVALID_STATE: "계정 상태가 올바르지 않아요.",
  ADMIN_ACCOUNT_NOT_FOUND: "계정을 찾을 수 없어요.",
  LOGIN_END_ACCOUNT_NOT_FOUND: "없거나 탈퇴한 계정이에요.",
  TOTP_SETUP_REQUIRED: "먼저 TOTP 설정을 시작해주세요.",
  OTP_CODE_INVALID: "OTP 코드가 올바르지 않아요.",
  ADMIN_API_KEY_INVALID: "유효하지 않거나 비활성화된 관리자 API 키예요.",
  ADMIN_API_KEY_MANAGEMENT_HUMAN_ONLY:
    "API 키로는 API 키를 관리(발급/폐기)할 수 없습니다. 관리자 계정으로 로그인해주세요.",
  /** 신고된 대화 원문 열기·처리는 사람 관리자만(P-83 "운영자가 열어 보고", API 키 자동화는 숫자·목록만) */
  CHAT_REPORT_HUMAN_ONLY: "신고된 대화는 운영자 계정으로만 열 수 있어요.",
  ADMIN_ACCOUNT_MANAGEMENT_HUMAN_ONLY:
    "관리자 가입 설정과 가입 승인은 사람 관리자 로그인으로만 바꿀 수 있어요.",
  /** 운영 자동화(API 키)가 쓰지 않는 개인정보 목록·회원 정지·환불 되돌리기·견적 쓰기·사장님 묶음(12-23 검토) */
  HUMAN_ADMIN_ONLY: "운영자 계정으로 로그인해서만 할 수 있어요. 자동화 키로는 쓸 수 없어요.",
  ADMIN_API_KEY_NOT_FOUND: "해당 API 키를 찾을 수 없어요.",
  /* --------------------------------- 토큰 관련 에러 메시지 (반드시 401으로 사용) (주의: 프론트호환성을 위해, 여기 외에 401 오류가 있으면 안됨) --------------------------------- */
  REFRESH_TOKEN_EXPIRED:
    "[REFRESH_TOKEN_INVALID] 리프레시 토큰이 만료되었습니다. 다시 로그인해주세요.",
  REFRESH_TOKEN_INVALID:
    "[REFRESH_TOKEN_INVALID] 리프레시 토큰이 유효하지 않습니다. 다시 로그인해주세요.",
  REFRESH_TOKEN_MISSING: "[REFRESH_TOKEN_INVALID] 리프레시 토큰이 없습니다. 다시 로그인해주세요.",
  REFRESH_TOKEN_WRONG_TYPE:
    "[REFRESH_TOKEN_INVALID] 리프레시 토큰의 타입이 올바르지 않습니다. 다시 로그인해주세요.",
  REFRESH_TOKEN_MISSING_REQUIRED_INFO:
    "[REFRESH_TOKEN_INVALID] 리프레시 토큰에 필수 정보가 누락되었습니다. 다시 로그인해주세요.",
  ACCESS_TOKEN_EXPIRED: "[ACCESS_TOKEN_INVALID] 액세스 토큰이 만료됐어요.",
  ACCESS_TOKEN_INVALID: "[ACCESS_TOKEN_INVALID] 액세스 토큰이 유효하지 않아요.",
  ACCESS_TOKEN_MISSING: "[ACCESS_TOKEN_INVALID] 액세스 토큰이 없어요.",
  ACCESS_TOKEN_WRONG_TYPE: "[ACCESS_TOKEN_INVALID] 액세스 토큰의 타입이 올바르지 않아요.",
  ACCESS_TOKEN_MISSING_REQUIRED_INFO:
    "[ACCESS_TOKEN_INVALID] 액세스 토큰에 필수 정보가 누락되었습니다. 다시 로그인해주세요.",
  ACCESS_TOKEN_ACCOUNT_NOT_FOUND: "[ACCESS_TOKEN_INVALID] 계정을 찾을 수 없어요.",
  ACCESS_TOKEN_ACCOUNT_INACTIVE: "[ACCESS_TOKEN_INVALID] 비활성화된 계정이에요.",
  /** 운영자 대신 입력(기획 I-41) 세션이 끝났거나 시간이 지났거나 관리자 계정이 꺼졌을 때 */
  ACT_AS_SESSION_ENDED: "[ACCESS_TOKEN_INVALID] 운영자 대신 입력이 끝났어요.",
  /**
   * 출입증은 멀쩡한데 서버가 계정을 확인하지 못함(DB가 잠깐 끊김 등, 503).
   * `[ACCESS_TOKEN_INVALID]`를 붙이지 않는다 — 웹이 그 글자를 보면 저장된 로그인을 지운다
   */
  AUTH_TEMPORARILY_UNAVAILABLE: "서버가 잠시 응답하지 않아요. 잠시 뒤 다시 시도해 주세요.",
  /** 로그인·회원가입 시 관리자 비활성 계정 차단 (401 ACCESS_TOKEN_* 와 구분) */
  ACCOUNT_INACTIVE: "지금은 쓸 수 없는 계정이에요. 카카오톡 채널 '픽케이크'로 문의해 주세요.",
  /* ------------------------------------------------------------------------------------------------------ */
  AUDIENCE_NOT_AUTHORIZED: "이 요청에 사용할 수 없는 로그인이에요.",
  JWT_TYPE_NOT_ALLOWED_FOR_ROUTE: "이 요청에 사용할 수 없는 토큰이에요.",
  /** 운영자 대신 입력(기획 I-41) 중 허용 목록(`@AllowActAs`)에 없는 경로 — 403 */
  ACT_AS_ROUTE_BLOCKED: "운영자 대신 입력 중에는 쓸 수 없는 기능이에요.",
  /** 운영자 대신 입력 중 들어간 가게가 아닌 다른 스토어 — 403 */
  ACT_AS_OTHER_STORE: "운영자 대신 입력 중인 가게만 열 수 있어요.",
  REQUIRED_TERMS_NOT_AGREED: "필수 약관에 모두 동의해야 가입할 수 있어요.",
  WITHDRAW_BLOCKED_ACTIVE_ORDERS:
    "진행 중인 주문이 있어 탈퇴할 수 없어요. 주문을 완료하거나 취소한 뒤 다시 시도해 주세요.",
} as const;

/**
 * 인증 관련 성공 메시지 상수
 */
export const AUTH_SUCCESS_MESSAGES = {
  PHONE_VERIFICATION_SENT: "인증번호가 발송됐어요.",
  PHONE_VERIFICATION_CONFIRMED: "인증번호가 확인됐어요.",
  PHONE_CHANGED: "휴대폰 번호가 변경됐어요.",
  ACCOUNT_WITHDRAWN: "회원 탈퇴가 완료됐어요.",
  ACCESS_TOKEN_REFRESHED: "새로운 Access Token이 발급됐어요.",
  LOGOUT_SUCCESS: "로그아웃이 완료됐어요.",
  LOGINS_ENDED: "모든 기기에서 로그아웃했어요.",
  ADMIN_TOTP_ENABLED: "Google OTP 2단계 인증이 활성화됐어요.",
} as const;

/**
 * JWT `aud` 클레임 값이자 API 경로 prefix (`/v1/consumer/...`, `/v1/seller/...`, `/v1/admin/...`).
 */
export const AUDIENCE = {
  CONSUMER: "consumer",
  SELLER: "seller",
  ADMIN: "admin",
} as const;
export type AudienceConst = (typeof AUDIENCE)[keyof typeof AUDIENCE];

/**
 * OAuth 공급자별 프론트 콜백 경로.
 * 환경별 차이는 도메인에서 처리하고, 경로는 코드 상수로 고정합니다.
 */
export const OAUTH_REDIRECT_PATHS = {
  GOOGLE: "/auth/login/google",
  KAKAO: "/auth/login/kakao",
  /** Apple Return URL — Services ID에 등록된 값과 정확히 일치해야 함(쿼리 아님, form_post로 옴) */
  APPLE: "/auth/login/apple",
  /** 네이버 Callback URL — 네이버 개발자센터 앱에 손님·사장님·환경별로 등록(손님·사장님이 앱 하나를 같이 씀) */
  NAVER: "/auth/login/naver",
} as const;

/**
 * Apple Developer 계정 식별자 — Team ID/Key ID/Services ID는 dev/staging/prod 구분 없이 공용(env),
 * Primary App ID(네이티브 앱)는 값이 고정이라 비밀도 아니어서 코드 상수로 둡니다.
 * `aud` 검증 시 Services ID(APPLE_CLIENT_ID, env)와 이 값을 모두 허용합니다.
 */
export const APPLE_PRIMARY_APP_ID = "com.product.picake";

/** Apple id_token 발급처 — issuer 검증에 사용 */
export const APPLE_ISSUER = "https://appleid.apple.com";

/**
 * Apple Return URL의 redirect_uri 베이스 도메인.
 * Apple Services ID의 Website URLs는 HTTPS 도메인만 등록 가능해 `PUBLIC_USER_DOMAIN`의 dev 값
 * (`http://localhost:3001`)을 재사용할 수 없습니다 — dev도 staging 도메인으로 고정합니다
 * (실제 콜백 처리는 스테이징 배포본이 담당, 로컬로 돌아오지 않음. web-user의
 * `getAppleAppSiteAssociation`과 동일한 "NODE_ENV 분기" 패턴).
 */
export function getAppleRedirectBaseUrl(nodeEnv: string | undefined): string {
  return nodeEnv === "production" ? "https://picakes.com" : "https://staging.picakes.com";
}

/**
 * 판매자 애플 로그인 Return URL(서버 주소, 2026-11-26 판매자 앱 심사 4.8).
 * 판매자 웹은 Vite 정적 앱이라 애플이 form_post로 보내는 응답을 받을 서버 경로가 없다 → 서버가 받아
 * `code`·`state`(+처음 한 번 오는 이름)만 판매자 웹 콜백(`PUBLIC_SELLER_DOMAIN` + `/auth/login/apple`)으로 넘긴다.
 * 애플 Services ID(`com.product.picake.web`)에 이 주소 둘(상용·staging)이 등록돼 있어야 하고(계정 주인만 등록 가능),
 * 로컬도 손님처럼 staging 주소를 쓴다(애플은 HTTPS 도메인만 받음 — 실제 처리는 staging 서버).
 * 토큰 교환의 redirect_uri도 이 값이라 판매자 웹 `appleAuthorizeUrl`과 글자까지 같아야 한다.
 */
export const SELLER_APPLE_CALLBACK_PATH = "/v1/seller/auth/apple/callback";

export function getSellerAppleRedirectUri(nodeEnv: string | undefined): string {
  const base =
    nodeEnv === "production" ? "https://api.picakes.com" : "https://api-staging.picakes.com";
  return `${base}${SELLER_APPLE_CALLBACK_PATH}`;
}

/** 관리자 `Admin.password_hash` bcrypt cost — `AuthAdminService.register`·`prisma/seed` 동일 */
export const ADMIN_BCRYPT_SALT_ROUNDS = 12;

/**
 * 손님 앱 심사(리뷰) 전용 로그인 코드를 확인하는 서버 환경값 이름.
 * 값은 6자리 코드의 SHA-256(16진수 64자)이고 GitHub Actions 비밀값으로만 넣는다(판매자와 같은 방식).
 * 코드도, 이 값도 공개 레포에 적지 않는다(6자리라 해시만 보여도 바로 풀린다). 값이 없으면 손님 심사용 로그인은 꺼진다.
 * 2026-11-15 전까지는 코드가 이 파일에 그대로 있어(공개 레포) 누구나 심사용 손님 계정으로 들어올 수 있었다 → 코드를 바꾸고 비밀값으로 옮김.
 * 테스트(CI·로컬 .env.test)는 테스트 전용 코드 000000의 해시를 쓴다(`scripts/ci/create-env-test.sh`).
 */
export const CONSUMER_REVIEW_LOGIN_CODE_HASH_ENV = "CONSUMER_REVIEW_LOGIN_CODE_SHA256";

/**
 * 심사용 계정을 식별하는 전용 마커 (`Consumer.phone`에 저장).
 * 실제 휴대폰 번호 형식(010-...)이 아니라서 실사용자 계정과 절대 겹치지 않습니다.
 * `AuthReviewLoginService`가 최초 호출 시 이 값으로 계정을 자동 생성(upsert)합니다.
 */
export const REVIEW_LOGIN_ACCOUNT_PHONE_MARKER = "REVIEW_ACCOUNT";

/**
 * 판매자 앱(픽케이크 사장님) 심사용 로그인 코드를 비교할 서버 환경값 이름 (I-48, SC-62).
 * 값은 6자리 코드의 SHA-256(16진수 64자)이고 GitHub Actions 비밀값으로만 넣는다. 코드도, 이 값도 공개 레포에 적지 않는다
 * (6자리라 해시만 보여도 바로 풀린다). 값이 없으면 판매자 심사용 로그인은 꺼진다(항상 코드 오류).
 */
export const SELLER_REVIEW_LOGIN_CODE_HASH_ENV = "SELLER_REVIEW_LOGIN_CODE_SHA256";

/**
 * 판매자 심사용 계정 표시 (`Seller.phone`). 실제 휴대폰 번호 형식이 아니라 실사용자와 겹치지 않는다.
 * 심사용 로그인 때 이 값으로 계정을 찾거나 만든다. 탈퇴하면 phone이 바뀌므로 다음 로그인 때 새로 만든다.
 */
export const SELLER_REVIEW_ACCOUNT_PHONE_MARKER = "REVIEW_SELLER_ACCOUNT";

/** 판매자 심사용 가게의 예시 주문을 넣은 손님 계정 표시 (`Consumer.phone`). 이 계정으로는 로그인하지 않는다 */
export const SELLER_REVIEW_SAMPLE_CONSUMER_PHONE_MARKER = "REVIEW_SELLER_SAMPLE_CONSUMER";

/** 실제 손님이 아닌 계정(앱 심사용, 예시 주문의 손님) — 관리자 숫자·회원 목록에서 뺀다 */
export const SAMPLE_CONSUMER_PHONE_MARKERS: string[] = [
  REVIEW_LOGIN_ACCOUNT_PHONE_MARKER,
  SELLER_REVIEW_SAMPLE_CONSUMER_PHONE_MARKER,
];

/** 실제 사장님이 아닌 계정(앱 심사용) — 관리자 숫자·회원 목록에서 뺀다. 예시 스토어만 있는 사장님은 실제 사장님이다 */
export const SAMPLE_SELLER_PHONE_MARKERS: string[] = [SELLER_REVIEW_ACCOUNT_PHONE_MARKER];

/** Google Authenticator 등 OTP 앱에 표시되는 발급자 이름 */
export const ADMIN_TOTP_ISSUER = "Picake Admin";

/**
 * 휴대폰 인증 목적 enum (종류)
 * DB `phone_verifications.purpose`에는 `{audience}:{purpose}` 형태로 저장합니다 (`PhoneUtil.composeStoredPhoneVerificationPurpose`).
 */
export enum PhoneVerificationPurpose {
  REGISTRATION = "registration",
  GOOGLE_REGISTRATION = "google_registration",
  KAKAO_REGISTRATION = "kakao_registration",
  APPLE_REGISTRATION = "apple_registration",
  NAVER_REGISTRATION = "naver_registration",
  PHONE_CHANGE = "phone_change",
  FIND_ACCOUNT = "find_account",
}

/**
 * 토큰 타입 상수
 */
export const TOKEN_TYPES = {
  ACCESS: "access",
  REFRESH: "refresh",
  TOTP_PENDING: "totp_pending",
  TOTP_SETUP_PENDING: "totp_setup_pending",
  /** 소셜 로그인에서 서버가 확인한 소셜 ID를 회원가입까지 들고 가는 가입표 */
  REGISTER: "register",
  /**
   * 운영자가 가게 대신 입력하는 짧은 출입증(기획 I-41). `aud: seller`, `sid`(세션 id), 60분.
   * 판매자 경로 가운데 `@AllowActAs()`를 붙인 경로만 받고(`AuthGuard`), 매 요청마다 세션 행을 확인한다(`JwtStrategy`).
   */
  ACT_AS: "act_as",
} as const;

/**
 * 카카오 간편가입(카카오싱크, 기획 I-59 B) 약관 태그 — 카카오 콘솔 [카카오 로그인] > [간편가입]에 같은 태그로 등록한다.
 * 손님·사장님이 카카오 앱 하나를 같이 써서, 로그인 요청의 service_terms로 각자 약관만 보여 준다(웹 oauth-login-url).
 * type은 우리 약관 종류 — 동의하면 그 종류의 지금 활성 버전으로 동의 이력을 남긴다.
 * type이 null인 "만 14세 이상"(법무 LG-02)은 약관 문서가 없어 동의 이력 대신 계정의 ageConfirmedAt에 남긴다.
 * 카카오 콘솔의 전용 "만 14세 이상 연령 동의"라 태그가 user_age_check로 고정이고 손님·사장님이 같이 쓴다(앱에 하나, 만 14세 미만은 카카오가 간편가입을 막음).
 * 2026-12-31부터 필수(운영자 — 그때까지 상용 가입 7건 모두 확인 시각이 차 있었다). 카카오에서 못 받았으면 웹이 가입 화면에서 받아 agreedToAge14로 보낸다.
 */
export const KAKAO_SERVICE_TERMS = {
  consumer: [
    { tag: "picake_c_tos", type: "CONSUMER_TERMS_OF_SERVICE", required: true },
    { tag: "picake_c_privacy", type: "CONSUMER_PRIVACY_POLICY", required: true },
    { tag: "picake_c_third_party", type: "CONSUMER_THIRD_PARTY_CONSENT", required: true },
    { tag: "picake_c_location", type: "CONSUMER_LOCATION_TERMS", required: false },
    { tag: "user_age_check", type: null, required: true },
  ],
  seller: [
    { tag: "picake_s_tos", type: "SELLER_TERMS_OF_SERVICE", required: true },
    { tag: "picake_s_privacy", type: "SELLER_PRIVACY_POLICY", required: true },
    { tag: "user_age_check", type: null, required: true },
  ],
} as const;

/**
 * JWT 토큰 만료 시간 상수
 */
export const JWT_EXPIRATION = {
  ACCESS_TOKEN: "30d",
  REFRESH_TOKEN: "30d",
  /** 관리자는 손님 정보를 보는 화면이라 짧게. 관리자 웹은 한 시간 쓰지 않으면 스스로 로그아웃한다 */
  ADMIN_TOKEN: "12h",
  /** 가입표 — 휴대폰 인증·약관 동의까지 넉넉하게 */
  REGISTER_TICKET: "30m",
} as const;

/**
 * Swagger 예시 데이터
 * 실제 API 응답·DTO와 맞춥니다
 */
export const SWAGGER_EXAMPLES = {
  CONSUMER_DATA: {
    id: "clxxxxconsumer",
    phone: "010-1234-5678",
    name: "홍길동",
    nickname: "귀여운_강아지_4821",
    profileImageUrl: "https://lh3.googleusercontent.com/a/example",
    isPhoneVerified: true,
    isActive: true,
    googleId: "google123456789",
    googleEmail: "user@gmail.com",
    kakaoId: "1234567890",
    kakaoEmail: "user@kakao.com",
    appleId: "001234.abcd1234efgh5678.5678",
    appleEmail: "user@privaterelay.appleid.com",
    naverId: "a1B2c3D4e5F6g7H8i9J0naverExample",
    createdAt: new Date("2024-01-01T00:00:00.000Z"),
    lastLoginAt: new Date("2024-01-01T00:00:00.000Z"),
  },
  SELLER_DATA: {
    id: "clxxxxseller",
    phone: "010-9876-5432",
    name: "김판매",
    nickname: "달콤한_마카롱_3159",
    profileImageUrl: "https://lh3.googleusercontent.com/a/example",
    isPhoneVerified: true,
    isActive: true,
    googleId: "google987654321",
    googleEmail: "seller@gmail.com",
    kakaoId: "9876543210",
    kakaoEmail: "seller@kakao.com",
    naverId: "z9Y8x7W6v5U4t3S2r1Q0naverExample",
    sellerVerificationStatus: "BUSINESS_VERIFIED" as const,
    createdAt: new Date("2024-01-01T00:00:00.000Z"),
    lastLoginAt: new Date("2024-01-01T00:00:00.000Z"),
  },
  ADMIN_DATA: {
    id: "clxxxxadmin",
    username: "seed_admin",
    isTotpEnabled: false,
    isActive: true,
    createdAt: new Date("2024-01-01T00:00:00.000Z"),
    lastLoginAt: new Date("2024-01-01T12:00:00.000Z"),
  },
  TOKEN_RESPONSE: {
    accessToken:
      "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJjbHh4eHhjb25zdW1lciIsImF1ZCI6ImNvbnN1bWVyIiwidHlwZSI6ImFjY2VzcyIsImlhdCI6MTcwNDA2NzIwMCwiZXhwIjoxNzM1Njg5NjAwfQ.example_sig",
    refreshToken:
      "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJjbHh4eHhjb25zdW1lciIsImF1ZCI6ImNvbnN1bWVyIiwidHlwZSI6InJlZnJlc2giLCJpYXQiOjE3MDQwNjcyMDAsImV4cCI6MTczNTY4OTYwMH0.example_sig",
  },
  ADMIN_LOGIN_TOTP_PENDING: {
    requireTotp: true,
    totpPendingToken:
      "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJjbHh4eHhhZG1pbiIsImF1ZCI6ImFkbWluIiwidHlwZSI6InRvdHBfcGVuZGluZyIsImlhdCI6MTcwNDA2NzIwMCwiZXhwIjoxNzA0MDcwMDAwfQ.example_sig",
  },
  ADMIN_LOGIN_TOTP_SETUP_REQUIRED: {
    requireTotpSetup: true,
    totpSetupPendingToken:
      "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJjbHh4eHhhZG1pbiIsImF1ZCI6ImFkbWluIiwidHlwZSI6InRvdHBfc2V0dXBfcGVuZGluZyIsImlhdCI6MTcwNDA2NzIwMCwiZXhwIjoxNzA0MDY5MDAwfQ.example_sig",
  },
  GOOGLE_CODE: "4/0AVGzR1BWFlPYjsU53FD39J4-JQPvDk5mcygFcOM0SBhus6Dw_8UsjZUxCvkKhtVIz92-1w",
  KAKAO_CODE: "abcde1234567890example",
  KAKAO_ID: "1234567890",
  KAKAO_EMAIL: "user@kakao.com",
  APPLE_CODE: "c1234567890abcdef.0.example_authorization_code",
  APPLE_ID: "001234.abcd1234efgh5678.5678",
  APPLE_EMAIL: "user@privaterelay.appleid.com",
  NAVER_CODE: "Ac3B9xNaverAuthCodeExample",
  NAVER_STATE: "f3c1a7e2b9d84c56",
  REGISTER_TOKEN:
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJ0eXBlIjoicmVnaXN0ZXIiLCJhdWQiOiJjb25zdW1lciIsInByb3ZpZGVyIjoia2FrYW8ifQ.example_sig",
  VERIFICATION_CODE: "123456",
} as const;

/**
 * Swagger 필드 설명 상수
 * 실제 검증 로직과 일치하는 설명을 제공합니다.
 */
export const SWAGGER_DESCRIPTIONS = {
  PHONE: "휴대폰 번호 (010, 011, 016, 017, 018, 019로 시작하는 10-11자리)",
  VERIFICATION_CODE: "인증번호 (6자리 숫자)",
  GOOGLE_CODE:
    "구글 OAuth Authorization Code (구매자/판매자 앱별 redirect_uri·클라이언트와 짝이 맞아야 함)",
  KAKAO_CODE: "카카오 OAuth Authorization Code (redirect_uri·REST API 키와 짝이 맞아야 함)",
  GOOGLE_ID: "구글 사용자 ID (userinfo `id`)",
  GOOGLE_EMAIL: "구글 계정 이메일",
  KAKAO_ID: "카카오 사용자 ID (`/v2/user/me`의 `id`)",
  KAKAO_EMAIL: "카카오 계정 이메일 (동의 항목에 따라 없을 수 있음)",
  APPLE_CODE: "애플 OAuth Authorization Code (Return URL·Services ID와 짝이 맞아야 함)",
  NAVER_CODE: "네이버 OAuth Authorization Code (콜백 주소의 code — 한 번만 쓸 수 있음)",
  NAVER_STATE:
    "네이버 로그인 요청 때 화면이 만든 state(콜백 주소의 state) — 화면이 자기 것과 같은지 먼저 확인하고, 토큰 발급에 그대로 넘긴다",
  REGISTER_TOKEN:
    "가입표 — 로그인 API가 400 PHONE_VERIFICATION_REQUIRED와 함께 준 registerToken(30분). 서버가 소셜 서비스에 확인한 ID·이메일(카카오·네이버는 받은 경우 전화번호·이름, 카카오는 간편가입 약관 동의도)이 들어 있어 가입은 이 값으로만 한다",
  USE_TICKET_PHONE:
    "카카오·네이버가 준 전화번호(가입표 안)로 가입하면 true — phone·문자 인증 없이 그 번호로 가입. false나 없으면 phone + 문자 인증",
  APPLE_ID: "애플 사용자 ID (id_token `sub`)",
  APPLE_EMAIL:
    "애플 계정 이메일 (id_token `email`, 릴레이 이메일 `@privaterelay.appleid.com` 포함 가능)",
  DISPLAY_NAME: "이름 (구글/애플 회원가입 시 필수, 1~50자)",
  NICKNAME: "표시용 닉네임 (구글 최초 가입 시 `{실명}_{난수}` 자동 부여 가능)",
  REFRESH_TOKEN: "리프레시 토큰",
  PHONE_VERIFICATION_PURPOSE:
    "인증 목적 enum — registration | google_registration | kakao_registration | apple_registration | naver_registration | phone_change | find_account (경로에 따라 audience는 consumer/seller로 고정)",
  PHONE_VERIFICATION_AUDIENCE:
    "요청 DTO에 포함되나, consumer/seller 각 인증 API에서는 서버가 audience를 덮어씁니다.",
  ADMIN_USERNAME: "관리자 아이디 (4-20자 영문·숫자·언더스코어)",
  ADMIN_PASSWORD: "관리자 비밀번호 (8자 이상, 영문 대소문자·숫자·특수문자 @$!%*?& 포함)",
} as const;

/** SMS 인증번호 입력 가능 시간(분) — `PhoneUtil.getExpirationTime`·`AuthPhoneService.sendVerificationCode`와 동일 */
export const PHONE_VERIFICATION_CODE_EXPIRY_MINUTES = 5;

/**
 * 문자 인증 남용 막기(2026-11-12 전체 검토): 같은 번호·목적은 30초 뒤에 다시 보내고,
 * 한 번호에 24시간 동안 10번까지 보낸다(문자는 보낼 때마다 비용). 인증번호는 5번 틀리면 다시 받게 한다.
 */
export const PHONE_VERIFICATION_RESEND_COOLDOWN_MS = 30 * 1000;
export const PHONE_VERIFICATION_DAILY_MAX = 10;
/**
 * 서버 전체 인증번호 문자 한도(모든 번호·손님·사장님 합침, 12-22 검토). 번호 하나의 한도만 있으면 번호를 바꿔 가며
 * IP 하나가 하루 수만 건을 보낼 수 있다(문자 요금, 모르는 사람에게 가는 문자 신고, 같은 잔액을 쓰는 알림톡까지 멈춤).
 * 넘으면 보내지 않고 운영 채널에 알린다. 지금 가입 수보다 훨씬 커서 평소에는 닿지 않는다 — 가입이 늘어 닿으면 올린다
 */
export const PHONE_VERIFICATION_GLOBAL_HOURLY_MAX = 60;
export const PHONE_VERIFICATION_GLOBAL_DAILY_MAX = 300;
export const PHONE_VERIFICATION_MAX_ATTEMPTS = 5;

/**
 * 휴대폰 인증번호 SMS 본문 템플릿.
 * SOLAPI로 발송되며, 90byte 초과 시 LMS로 자동 전환됩니다.
 * 번호 바로 뒤에 조사를 붙이지 않는다 — 끝 숫자에 따라 을/를이 달라 열 번에 여섯 번은 틀린 말이 갔다("482913를", 12-23 검토).
 */
export function buildPhoneVerificationSmsText(code: string): string {
  return `[Picake] 인증번호 ${code} (${PHONE_VERIFICATION_CODE_EXPIRY_MINUTES}분 안에 입력해 주세요)`;
}
