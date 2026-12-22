import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from "@nestjs/common";

import { AUTH_ERROR_MESSAGES } from "@apps/backend/modules/auth/constants/auth.constants";
import type { AuthenticatedUser } from "@apps/backend/modules/auth/types/auth.types";

/**
 * 사람 관리자(아이디·비밀번호·OTP로 로그인)만 되는 경로. 운영 자동화의 관리자 API 키(`isApiKey`)는 막는다.
 *
 * 자동화(hq 매일 브리핑·주간 수집·배너·약관 올리기)가 쓰는 경로 — 통계, 가게·입점 요청·환불 후보·견적 요청 목록,
 * 채팅 요약, 배너·공지·약관·업로드 — 에는 붙이지 않는다. 그 밖의 경로에는 읽기에도 붙인다: 견적 상세에는 손님 이름·번호가,
 * 가게별 견적에는 로그인 없이 쓸 수 있는 견적 링크 열쇠가, 주문 상세에는 환불 계좌가 나온다(12-23 검토).
 * 새 관리자 경로를 만들면 `human-admin.guard.spec.ts`의 목록 가운데 하나에 넣는다(빠지면 시험이 막는다).
 *
 * 반드시 경로(메서드)에 붙인다. 컨트롤러의 `@Auth`(AuthGuard)가 먼저 돌아 `req.user`를 채운 뒤에 돌아야 한다.
 * 사용자가 없으면(순서가 어긋남) 막는다.
 */
@Injectable()
export class HumanAdminGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const user = context.switchToHttp().getRequest<{ user?: AuthenticatedUser }>().user;
    if (!user || user.isApiKey) throw new ForbiddenException(AUTH_ERROR_MESSAGES.HUMAN_ADMIN_ONLY);
    return true;
  }
}
