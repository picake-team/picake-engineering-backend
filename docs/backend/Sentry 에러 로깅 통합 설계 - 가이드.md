# Sentry 에러 로깅 통합 설계 가이드

## 📋 개요

본 문서는 Picake 백엔드에 구현된 Sentry 에러 로깅 시스템의 구조와 동작 방식을 설명하는 가이드입니다.

**최종 업데이트**: 2026-08-03  
**대상**: `apps/backend` 디렉토리

---

## 1. 시스템 아키텍처

### 1.1 전체 구조

```
┌─────────────────────────────────────────────────────────────┐
│                    NestJS Application                        │
├─────────────────────────────────────────────────────────────┤
│                                                               │
│  ┌──────────────────────────────────────────────────────┐  │
│  │         Global Exception Filter                        │  │
│  │  (ErrorResponseInterceptor)                            │  │
│  │  - 모든 예외 캐치                                       │  │
│  │  - 민감 정보 마스킹 (SensitiveDataUtil)                 │  │
│  │  - 로깅 (LoggerUtil)                                    │  │
│  │  - Sentry 전송 (SentryUtil)                             │  │
│  └──────────────────────────────────────────────────────┘  │
│                          │                                   │
│                          ▼                                   │
│  ┌──────────────────────────────────────────────────────┐  │
│  │         LoggerUtil (Static Utility)                   │  │
│  │  - 개발/검증 환경에서만 로깅                            │  │
│  │  - NestJS Logger 래퍼                                   │  │
│  │  - 콘솔 출력                                            │  │
│  └──────────────────────────────────────────────────────┘  │
│                          │                                   │
│                          ▼                                   │
│  ┌──────────────────────────────────────────────────────┐  │
│  │         SentryUtil (Static Utility)                   │  │
│  │  - 검증/상용 환경에서만 전송                            │  │
│  │  - 5xx 에러만 전송                                      │  │
│  │  - 에러 레벨 결정                                       │  │
│  └──────────────────────────────────────────────────────┘  │
│                          │                                   │
│                          ▼                                   │
│  ┌──────────────────────────────────────────────────────┐  │
│  │         Sentry SDK (@sentry/nestjs)                    │  │
│  │  - 초기화: sentry.config.ts                             │  │
│  │  - 검증/상용 환경에서만 활성화                           │  │
│  │  - Transaction 비활성화 (에러만 전송)                   │  │
│  └──────────────────────────────────────────────────────┘  │
│                                                               │
└─────────────────────────────────────────────────────────────┘
                          │
                          ▼
        ┌─────────────────────────┐
        │   Sentry Cloud          │
        │   (검증/상용 환경)        │
        └─────────────────────────┘
```

### 1.2 디렉토리 구조

```
apps/backend/src/
├── common/
│   ├── config/
│   │   └── sentry.config.ts              # Sentry 초기화 설정
│   ├── interceptors/
│   │   └── error-response.interceptor.ts # 전역 예외 필터
│   └── utils/
│       ├── logger.util.ts                # 로깅 유틸리티
│       ├── sentry.util.ts                 # Sentry 유틸리티
│       └── sensitive-data.util.ts         # 민감 정보 마스킹
├── main.ts                                # 애플리케이션 진입점
└── ...
```

---

## 2. Sentry 초기화 설정

**위치**: `apps/backend/src/common/config/sentry.config.ts`

**역할**: Sentry SDK 초기화 및 환경별 설정

**주요 설정**:

- 검증(staging) 또는 상용(production) 환경에서만 초기화
- `tracesSampleRate: 0`: Transaction 비활성화 (에러 이벤트만 전송하여 비용 절감)
- `sendDefaultPii: false`: 기본 PII 데이터 수집 비활성화 (개인정보 보호)
- `environment`: 환경 태그 자동 설정
- `release`: 배포 태그(`SENTRY_RELEASE`, 예: `backend/production-v0.0.24` → `backend-production-v0.0.24`). 배포 워크플로가 `.env`에 넣는다. 어느 배포부터 난 오류인지 본다
- `beforeSend`: `SentryUtil.scrubEvent`로 보내기 전에 개인정보를 가린다(6.2)
- 앱이 켜지다 실패하면(`main.ts` bootstrap catch) `SentryUtil.flush`로 최대 2초 전송을 기다린 뒤 종료한다. 바로 `process.exit`하면 전송 전에 꺼진다
- production은 서버 로그를 남기지 않으므로(`LoggerUtil`) Sentry가 유일한 오류 기록이다

## 3. 환경별 동작 방식

### 3.1 개발 환경 (development)

**로깅**:

- ✅ `LoggerUtil.log()`: 콘솔에 로그 출력
- ✅ `morgan`: HTTP 요청 로깅 (main.ts에서 설정)
- ❌ Sentry: 비활성화

**에러 확인 방법**:

- 로컬 콘솔에서 직접 확인
- 개발 서버 실행 시 터미널에 모든 로그 출력

**설정**:

```env
NODE_ENV=development
SENTRY_DSN=  # 비어있거나 설정하지 않음
```

### 3.2 검증 환경 (staging)

**로깅**:

- ✅ `LoggerUtil.log()`: 콘솔에 로그 출력
- ✅ `morgan`: HTTP 요청 로깅
- ✅ Sentry: 활성화 (5xx 에러만 전송)

**에러 확인 방법**:

- **로깅**: AWS 콘솔 Session Manager로 서버에 들어가 확인(22번 포트는 닫혀 있음)
  ```bash
  sudo -u ec2-user -i pm2 logs picake-backend-staging --lines 100
  ```
- **에러**: Sentry 대시보드에서 확인

**설정**:

```env
NODE_ENV=staging
SENTRY_DSN=<환경 변수로 설정>
```

### 3.3 상용 환경 (production)

**로깅**:

- ❌ `LoggerUtil.log()`: 로깅하지 않음 (성능 최적화)
- ❌ `morgan`: 비활성화
- ✅ Sentry: 활성화 (5xx 에러만 전송)

**에러 확인 방법**:

- **로깅**: 운영 환경에서는 로깅 비활성화 (성능 최적화)
- **에러**: Sentry 대시보드에서만 확인

**설정**:

```env
NODE_ENV=production
SENTRY_DSN=<환경 변수로 설정>
```

---

## 4. Sentry 프로젝트 설정

### 4.1 프로젝트 생성

1. **플랫폼**: Nest.js
2. **알림**: 중요 이슈, 이메일로 알림 (Slack, Discord는 유료 플랜)
3. **프로젝트 이름**: `picake-backend-staging` (검증 환경)

### 4.2 환경 변수 설정

각 환경별 `.env` 파일에 추가:

```env
# .env.development
NODE_ENV=development
SENTRY_DSN=  # 비어있거나 설정하지 않음

# .env.staging
NODE_ENV=staging
SENTRY_DSN=<환경 변수로 설정>

# .env.production
NODE_ENV=production
SENTRY_DSN=<환경 변수로 설정>
```

### 4.3 Sentry 초기화

`main.ts`에서 자동으로 초기화됩니다:

```typescript
// apps/backend/src/main.ts
import { initializeSentry } from "@apps/backend/common/config/sentry.config";
import { SentryUtil } from "@apps/backend/common/utils/sentry.util";

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule);
  const configService = app.get(ConfigService);

  // LoggerUtil 초기화
  LoggerUtil.initialize(configService);

  // SentryUtil 초기화
  SentryUtil.initialize(configService);

  // Sentry 초기화
  initializeSentry(configService);

  // ... 나머지 설정 ...
}
```

---

## 5. 에러 추적 및 디버깅

### 5.1 Response ID를 통한 추적

모든 에러 응답에는 `responseId`가 포함되어 있으며, 이 ID는 Sentry의 태그로도 전송됩니다.

**클라이언트에서 사용**:

1. 에러 응답에서 `responseId` 추출
2. Sentry 대시보드에서 `responseId` 태그로 검색
3. 해당 에러의 상세 정보 확인

**예시**:

```json
{
  "success": false,
  "data": { ... },
  "responseId": "1706004000000-error-uuid-hex",
  "statusCode": 500
}
```

Sentry에서 태그: `responseId: 1706004000000-error-uuid-hex`

함께 붙는 태그: `method`(GET·POST 등), `route`(경로 패턴, 예: `/v1/consumer/orders/:id`. 매칭 전 오류는 `unmatched`). 실제 주소는 ID·쿼리에 개인정보가 들어갈 수 있어 넣지 않는다.

## 6. 민감 정보 보호

### 6.1 자동 마스킹

`SensitiveDataUtil`을 통해 자동으로 민감 정보가 마스킹됩니다:

- 이메일: `user@example.com` → `u***@example.com`
- 전화번호: `010-1234-5678` → `010-****-5678`
- 토큰: `Bearer abc123...` → `Bearer ***`
- 기타 민감 필드 자동 감지 및 마스킹

### 6.2 Sentry 전송 전 필터링

모든 이벤트는 `Sentry.init`의 `beforeSend`(`SentryUtil.scrubEvent`)를 거친다. 어디서 `captureException`을 불렀든 똑같이 적용된다.

1. 예외 메시지·메시지·breadcrumb: 이메일, 휴대폰 번호(`01X` 10~11자리, 하이픈 유무 무관), `Bearer` 토큰을 가린다(`SentryUtil.scrubText`). Prisma 입력 오류 메시지에는 넣으려던 값이 그대로 들어가기 때문이다
2. extra: 키 이름(password·token·phone·email 등)으로 가리고(`SensitiveDataUtil.maskSensitiveFields`), 안의 문자열도 1번처럼 가린다
3. 요청: 본문과 쿠키는 보내지 않는다. 머리글은 살피는 데 쓰는 것(`KEPT_REQUEST_HEADERS` — host·user-agent·content-type·content-length·accept-language·origin·referer)만 남긴다. SDK는 `sendDefaultPii: false`여도 로그인 토큰(`authorization`)과 관리자 키(`x-admin-api-key`)를 그대로 붙인다(2026-12-23 실제 SDK 10.78과 가짜 수집 서버로 확인)
4. 바깥으로 부른 요청 기록(http breadcrumb): 주소의 `?` 뒤(`http.query`)를 뺀다. 공공데이터 키(`serviceKey`)가 실린다
5. 주소·transaction 어디에 있든 견적 링크 열쇠(`/quote-links/…`, `/q/…`), 디스코드 웹후크 열쇠(`/webhooks/번호/…`), `latitude`·`longitude` 값을 지운다

`ErrorResponseInterceptor`의 `sanitizeError`·`maskSensitiveFields`는 서버 로그용이다(검증 환경에서만 찍힘).

---

## 7. 프론트엔드 Sentry (web-user / web-seller)

프론트엔드도 백엔드와 같은 정책(development 비활성화, API 에러는 5xx·네트워크 오류만 전송)으로 Sentry가 연동되어 있습니다.
구현과 설정은 [picake-engineering-web](https://github.com/picake-team/picake-engineering-web) 레포의 각 앱 `common/config/sentry.config.ts`, `common/utils/sentry.util.ts`와 `docs/web-user/기술 스택 - 가이드.md`를 참고하세요.

---------- | ---------------- | ----------------------------------------------------------- |
| web-user | `@sentry/nextjs` | `NEXT_PUBLIC_NODE_ENV`가 staging/production이고 DSN 설정 시 |
| web-seller | `@sentry/react` | `VITE_PUBLIC_NODE_ENV`가 staging/production이고 DSN 설정 시 |

- development 환경에서는 Sentry 비활성화
- API 에러는 5xx·네트워크 오류만 전송 (4xx 제외)
- 자세한 구현: 각 앱의 `common/config/sentry.config.ts`, `common/utils/sentry.util.ts`

---

## 8. 에러 분류 및 전송 규칙 (백엔드)

### 8.1 에러 분류

1. **5xx 에러 (서버 에러)**
   - 항상 Sentry로 전송
   - 예: DB 연결 실패, 외부 API 호출 실패, 예상치 못한 예외

2. **4xx 에러 (클라이언트 에러)**
   - Sentry로 전송하지 않음
   - 예: 잘못된 요청, 권한 없음, 리소스 없음
   - 이유: 노이즈 방지 (너무 많은 클라이언트 에러가 Sentry에 쌓임)

3. **비즈니스 로직 에러**
   - 서비스에서 직접 `SentryUtil.captureException()` 호출
   - 예: DB 연결 실패, WebSocket 연결 에러, 알림 발송 실패(`notification-order-dispatch.service.ts`의 픽업/재입금 안내 발송 등)

4. **Nest 예외가 아닌데 4xx인 에러** (2026-12-23)
   - 요청 본문이 JSON 한도(기본 100kb)를 넘으면 body-parser가 Nest 예외가 아닌 `type: "entity.too.large"` 오류를 낸다. 그대로 두면 500·빈 글이 되고 Sentry에 `error`로 쌓였다 → 공통 오류 응답(`localizeKnownException`)이 413 "보내는 내용이 너무 커요…"로 바꿔 보내고 Sentry에는 보내지 않는다
   - 읽고 저장하는 사이 다른 요청이 지우거나 같은 것을 만든 경우(Prisma `P2025`·`P2003`·`P2002`, "Inconsistent query result")는 409 "그사이 바뀐 내용이 있어요…"로 답하고, 코드 잘못으로도 날 수 있어 **원래 오류를 `warning`으로 남긴다**(2026-12-24). 새 기능에서 이 경고가 자주 보이면 겹침이 아니라 결함이다
   - 업로드 파일이 10MB를 넘을 때 multer의 영어 "File too large"(413)도 같은 곳에서 "파일이 너무 커요. 10MB 이하로 올려 주세요."로 바꾼다(웹은 영어 글을 보이지 않고 "일시적인 오류"만 보였다)

5. **401로 돌려주지만 남겨야 하는 에러**
   - 로그인 확인(`jwt.strategy.ts`) 중 DB 오류처럼 토큰과 무관한 실패는 401로 응답해 위 2번 규칙으로는 안 남는다 → `SentryUtil.captureExceptionThrottled`로 남긴다
   - 장애 중에는 모든 요청이 여기로 오므로 같은 key는 1분에 한 번만 보낸다(무료 플랜 한도 보호)

### 8.2 에러 레벨

`SentryUtil.getErrorLevel()`에 의해 자동 결정:

- `500+`: `error`
- `400-499`: `warning` (하지만 전송하지 않음)
- 기타: `info`
