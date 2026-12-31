import {
  CallHandler,
  ExecutionContext,
  HttpException,
  Injectable,
  NestInterceptor,
} from "@nestjs/common";
import { HTTP_CODE_METADATA } from "@nestjs/common/constants";
import { Reflector } from "@nestjs/core";
import { Observable, catchError, concatMap, from, throwError } from "rxjs";
import { localizeKnownException } from "@apps/backend/common/interceptors/error-response.interceptor";
import { ActAsAuditService } from "@apps/backend/modules/act-as/services/act-as-audit.service";
import {
  type AdminAccessRequest,
  AdminAccessLogService,
} from "@apps/backend/modules/admin-access-log/services/admin-access-log.service";
import { AUDIENCE } from "@apps/backend/modules/auth/constants/auth.constants";
import type { AuthenticatedUser } from "@apps/backend/modules/auth/types/auth.types";

type Recorder = (status: number, data?: unknown) => Promise<void>;

/**
 * 운영자가 한 요청을 성공·실패 모두 남기는 전역 인터셉터(`app.module.ts`). 손님·사장님 요청은 그대로 지나간다.
 * - 가게 대신 입력 중 요청(`req.user.actor`, 기획 I-41) → 대신 입력 기록
 * - 관리자 요청(관리자 API 키 포함) → 관리자 접속 기록
 * 가드에서 막힌 요청은 여기까지 오지 않는다(대신 입력 중 막힌 요청은 `AuthGuard`가 남긴다).
 */
@Injectable()
export class AdminAuditInterceptor implements NestInterceptor {
  constructor(
    private readonly actAsAudit: ActAsAuditService,
    private readonly accessLog: AdminAccessLogService,
    private readonly reflector: Reflector,
  ) {}

  private recorderFor(req: AdminAccessRequest & { user?: AuthenticatedUser }): Recorder | null {
    const user = req.user;
    if (user?.actor) {
      const { sessionId } = user.actor;
      return (status, data) => this.actAsAudit.record(sessionId, req, status, data);
    }
    if (user?.aud === AUDIENCE.ADMIN) {
      return (status, data) => this.accessLog.record(user, req, status, data);
    }
    return null;
  }

  /** 실제로 나갈 응답 코드(그사이 바뀜 409·본문 너무 큼 413은 오류 필터가 바꾼다) */
  private statusOf(err: unknown): number {
    const known = localizeKnownException(err);
    return known instanceof HttpException ? known.getStatus() : 500;
  }

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== "http") return next.handle();
    const req = context.switchToHttp().getRequest();
    const record = this.recorderFor(req);
    if (!record) return next.handle();

    // 응답 코드는 응답을 보낼 때 정해지므로 경로 표시(@HttpCode)나 Nest 기본값으로 센다
    const okStatus =
      this.reflector.get<number | undefined>(HTTP_CODE_METADATA, context.getHandler()) ??
      (req.method === "POST" ? 201 : 200);

    return next.handle().pipe(
      concatMap(async (data: unknown) => {
        await record(okStatus, data);
        return data;
      }),
      catchError((err: unknown) =>
        from(record(this.statusOf(err))).pipe(concatMap(() => throwError(() => err))),
      ),
    );
  }
}
