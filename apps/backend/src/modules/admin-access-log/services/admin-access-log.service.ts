import { Injectable } from "@nestjs/common";
import { PrismaService } from "@apps/backend/infra/database/prisma.service";
import { SentryUtil } from "@apps/backend/common/utils/sentry.util";
import {
  type ActAsAuditRequest,
  actAsRouteTemplate,
} from "@apps/backend/modules/act-as/utils/act-as-audit.util";
import { adminAccessTargetIds } from "@apps/backend/modules/admin-access-log/utils/admin-access-target.util";

/** 기록에 필요한 요청 모양(Express Request의 일부) */
export type AdminAccessRequest = ActAsAuditRequest & { ip?: string };

interface Admin {
  id: string;
  /** 관리자 API 키는 "api-key:이름" */
  username?: string;
}

/**
 * 관리자 접속 기록(개인정보의 안전성 확보조치 기준 제8조 ①): 누가·언제·어디서·누구 것을·무엇을.
 * 검색어·보낸 값·응답 내용은 남기지 않는다. 1년 뒤(관리자 권한을 주고 거둔 줄은 3년 뒤) DataRetentionService가 지운다.
 * 기록이 실패해도 관리자 일은 막지 않고 Sentry로 남긴다.
 */
@Injectable()
export class AdminAccessLogService {
  constructor(private readonly prisma: PrismaService) {}

  async record(
    admin: Admin,
    req: AdminAccessRequest,
    status: number,
    responseData?: unknown,
  ): Promise<void> {
    try {
      await this.prisma.adminAccessLog.create({
        data: {
          adminId: admin.id,
          adminUsername: admin.username ?? "",
          ip: req.ip?.slice(0, 45),
          method: req.method.toUpperCase().slice(0, 8),
          route: actAsRouteTemplate(req),
          targetIds: adminAccessTargetIds(req.params, responseData),
          status,
        },
      });
    } catch (error) {
      SentryUtil.captureExceptionThrottled("admin-access-log", 60_000, error, "error", {
        module: "admin-access-log",
        operation: "record",
      });
    }
  }
}
