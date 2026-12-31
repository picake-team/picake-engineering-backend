import { Module } from "@nestjs/common";
import { LoginSessionService } from "@apps/backend/modules/login-session/services/login-session.service";
import { NotificationModule } from "@apps/backend/modules/notification/notification.module";

/** 로그아웃과 "모든 기기 로그인 끊기" */
@Module({
  imports: [NotificationModule],
  providers: [LoginSessionService],
  exports: [LoginSessionService],
})
export class LoginSessionModule {}
