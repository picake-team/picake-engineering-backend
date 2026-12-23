import { Injectable, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { PrismaService } from "@apps/backend/infra/database/prisma.service";
import { LoggerUtil } from "@apps/backend/common/utils/logger.util";
import { SentryUtil } from "@apps/backend/common/utils/sentry.util";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * 하루 지난 문자 인증 기록 지우기(하루 한 번, 켜질 때도 한 번).
 * 기록에는 휴대폰 번호가 그대로 있는데, 인증을 마친 줄은 지우는 곳이 없어 가입하지 않고 나간 사람의 번호까지 계속 쌓였다(12-23 검토).
 * 이 기록을 보는 곳은 하루 보낸 횟수(24시간)와 인증 확인(1시간)뿐이라 하루가 지나면 쓸 일이 없다.
 */
@Injectable()
export class PhoneVerificationCleanupService implements OnModuleInit, OnModuleDestroy {
  private timer?: ReturnType<typeof setInterval>;

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit(): void {
    void this.purgeOld();
    this.timer = setInterval(() => void this.purgeOld(), DAY_MS);
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** 실패해도 던지지 않는다. @returns 지운 줄 수 */
  async purgeOld(now: Date = new Date()): Promise<number> {
    try {
      const { count } = await this.prisma.phoneVerification.deleteMany({
        where: { createdAt: { lt: new Date(now.getTime() - DAY_MS) } },
      });
      if (count > 0)
        LoggerUtil.log(`[PhoneVerificationCleanup] 하루 지난 인증 기록 ${count}줄 삭제`);
      return count;
    } catch (e) {
      SentryUtil.captureException(e, "warning", {
        module: "auth",
        operation: "phone-verification-purge",
      });
      return 0;
    }
  }
}
