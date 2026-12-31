import { Global, Module } from "@nestjs/common";
import { AdminAccessLogService } from "@apps/backend/modules/admin-access-log/services/admin-access-log.service";

/** 관리자 접속 기록. 전역 인터셉터(관리자 요청)와 관리자 로그인이 같이 써서 전역 모듈이다 */
@Global()
@Module({
  providers: [AdminAccessLogService],
  exports: [AdminAccessLogService],
})
export class AdminAccessLogModule {}
