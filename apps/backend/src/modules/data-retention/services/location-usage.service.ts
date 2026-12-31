import { Injectable } from "@nestjs/common";
import type { LocationUsagePurpose } from "@apps/backend/infra/database/prisma/generated/client";
import { PrismaService } from "@apps/backend/infra/database/prisma.service";
import { SentryUtil } from "@apps/backend/common/utils/sentry.util";

/**
 * 위치정보 이용사실 확인자료(위치정보법 제16조 ②). 로그인한 손님의 위치를 쓸 때 누가·무엇에·언제만 적는다(좌표 없음).
 * 로그인하지 않은 손님은 누구의 위치인지 알 수 없어 적지 않는다. 6개월 뒤 DataRetentionService가 지운다.
 */
@Injectable()
export class LocationUsageService {
  constructor(private readonly prisma: PrismaService) {}

  /** 기다리지 않고 부른다. 실패해도 손님 화면을 막지 않는다 */
  async record(consumerId: string | undefined, purpose: LocationUsagePurpose): Promise<void> {
    if (!consumerId) return;
    try {
      await this.prisma.locationUsageLog.create({ data: { consumerId, purpose } });
    } catch (error) {
      SentryUtil.captureExceptionThrottled("location-usage-log", 60_000, error, "warning", {
        module: "data-retention",
        operation: "location-usage-log",
      });
    }
  }
}
