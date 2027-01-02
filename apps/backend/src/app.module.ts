import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from "@nestjs/core";
import { ThrottlerModule } from "@nestjs/throttler";
import { DatabaseModule } from "@apps/backend/infra/database/database.module";
import { ConsumerApiModule } from "@apps/backend/apis/consumer/consumer-api.module";
import { SellerApiModule } from "@apps/backend/apis/seller/seller-api.module";
import { AdminApiModule } from "@apps/backend/apis/admin/admin-api.module";
import { AiApiModule } from "@apps/backend/apis/ai/ai-api.module";
import { SuccessResponseInterceptor } from "@apps/backend/common/interceptors/success-response.interceptor";
import { ErrorResponseInterceptor } from "@apps/backend/common/interceptors/error-response.interceptor";
import { MaintenanceGuard } from "@apps/backend/common/guards/maintenance.guard";
import { AppThrottlerGuard } from "@apps/backend/common/guards/app-throttler.guard";
import { ActAsAuditModule } from "@apps/backend/modules/act-as/act-as-audit.module";
import { AdminAccessLogModule } from "@apps/backend/modules/admin-access-log/admin-access-log.module";
import { AdminAuditInterceptor } from "@apps/backend/modules/admin-access-log/interceptors/admin-audit.interceptor";
import { DataRetentionModule } from "@apps/backend/modules/data-retention/data-retention.module";
import { SearchNotifyModule } from "@apps/backend/modules/search-notify/search-notify.module";

/**
 * NestJS 애플리케이션의 루트 모듈
 * 모든 기능 모듈들을 통합하는 메인 모듈
 */
@Module({
  imports: [
    // 환경 변수 설정 모듈
    ConfigModule.forRoot({
      isGlobal: true, // 전역에서 사용 가능하도록 설정

      // 환경별 .env 파일 자동 로드
      // - development: .env.development
      // - staging: .env.staging (github workflow)
      // - production: .env.production (github workflow)
      envFilePath: [`.env.${process.env.NODE_ENV}`],
      ignoreEnvFile: false, // 모든 환경에서 .env 파일 사용
    }),

    // Rate Limiting 모듈
    ThrottlerModule.forRoot([
      {
        ttl: 60000, // 1분
        limit: 100, // 1분당 100회 요청 제한
      },
    ]),

    // 데이터베이스 모듈
    DatabaseModule,

    // 운영자 대신 입력(기획 I-41) 요청 기록 — 전역(가드·인터셉터가 씀)
    ActAsAuditModule,

    // 관리자 접속 기록 — 전역(인터셉터·관리자 로그인이 씀)
    AdminAccessLogModule,

    // 보관 기간이 지난 기록 지우기(하루 한 번)
    DataRetentionModule,

    // 새 가게·상품 주소를 네이버에 알리기(10분마다, 상용만)
    SearchNotifyModule,

    // Consumer API 모듈
    ConsumerApiModule,

    // Seller API 모듈
    SellerApiModule,

    // Admin API 모듈
    AdminApiModule,

    // 손님·사장님이 쓰는 AI 앱이 부르는 API(로그인 연결·MCP)
    AiApiModule,
  ],
  providers: [
    // 전역 Success Response Interceptor 등록 // 성공적인 응답을 통일된 형태로 변환
    {
      provide: APP_INTERCEPTOR,
      useClass: SuccessResponseInterceptor,
    },
    // 관리자 요청과 가게 대신 입력(기획 I-41) 중 요청을 모두 남김(손님·사장님 요청은 그대로 지나감)
    {
      provide: APP_INTERCEPTOR,
      useClass: AdminAuditInterceptor,
    },
    // 전역 Error Response Interceptor 등록 // 예외 처리를 통일된 형태로 처리
    {
      provide: APP_FILTER,
      useClass: ErrorResponseInterceptor,
    },
    // 전역 점검 모드 Guard 등록 (ThrottlerGuard 보다 먼저 실행)
    {
      provide: APP_GUARD,
      useClass: MaintenanceGuard,
    },
    // 전역 Rate Limiting Guard 등록 (ThrottlerGuard + @ThrottleMessage로 경로별 429 안내 글)
    {
      provide: APP_GUARD,
      useClass: AppThrottlerGuard,
    },
  ],
})
export class AppModule {}
