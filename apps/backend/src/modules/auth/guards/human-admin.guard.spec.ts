import { ExecutionContext, ForbiddenException } from "@nestjs/common";
import { GUARDS_METADATA } from "@nestjs/common/constants";
import { describe, expect, it } from "vitest";

import { AdminApiModule } from "@apps/backend/apis/admin/admin-api.module";
import { AdminActAsSessionController } from "@apps/backend/apis/admin/controllers/act-as-session.controller";
import { AdminManagementController } from "@apps/backend/apis/admin/controllers/admin-management.controller";
import { AdminApiKeyManagementController } from "@apps/backend/apis/admin/controllers/api-key-management.controller";
import { AdminAuthController } from "@apps/backend/apis/admin/controllers/auth.controller";
import { AdminChatController } from "@apps/backend/apis/admin/controllers/chat-report.controller";
import { AdminHomeBannerController } from "@apps/backend/apis/admin/controllers/home-banner.controller";
import { AdminMemberManagementController } from "@apps/backend/apis/admin/controllers/member-management.controller";
import { AdminMypageController } from "@apps/backend/apis/admin/controllers/mypage.controller";
import { AdminNoticeController } from "@apps/backend/apis/admin/controllers/notice.controller";
import { AdminOrderManagementController } from "@apps/backend/apis/admin/controllers/order-management.controller";
import { AdminQnaController } from "@apps/backend/apis/admin/controllers/qna.controller";
import { AdminQuoteRequestManagementController } from "@apps/backend/apis/admin/controllers/quote-request-management.controller";
import { AdminSellerSegmentManagementController } from "@apps/backend/apis/admin/controllers/seller-segment-management.controller";
import { AdminStatisticsController } from "@apps/backend/apis/admin/controllers/statistics.controller";
import { AdminStoreEntryRequestManagementController } from "@apps/backend/apis/admin/controllers/store-entry-request-management.controller";
import { AdminStoreManagementController } from "@apps/backend/apis/admin/controllers/store-management.controller";
import { AdminTermsController } from "@apps/backend/apis/admin/controllers/terms.controller";
import { AdminUploadController } from "@apps/backend/apis/admin/controllers/upload.controller";
import { HumanAdminGuard } from "@apps/backend/modules/auth/guards/human-admin.guard";

function contextFor(user: unknown): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  } as unknown as ExecutionContext;
}

function guardsOf(controller: { prototype: object }, method: string): unknown[] {
  const handler = (controller.prototype as Record<string, unknown>)[method];
  if (typeof handler !== "function") throw new Error(`no handler ${method}`);
  return (Reflect.getMetadata(GUARDS_METADATA, handler) as unknown[] | undefined) ?? [];
}

function allHandlers(controller: { prototype: object }): string[] {
  const proto = controller.prototype as Record<string, unknown>;
  return Object.getOwnPropertyNames(proto).filter((name) => {
    const handler = proto[name];
    return (
      name !== "constructor" &&
      typeof handler === "function" &&
      Reflect.getMetadata("path", handler) !== undefined
    );
  });
}

describe("사람 관리자 전용 경로(12-23 검토 — 관리자 API 키가 새도 할 수 있는 일을 줄임)", () => {
  const guard = new HumanAdminGuard();

  it("API 키는 막고, 사람 관리자는 통과, 사용자가 없으면(순서가 어긋남) 막는다", () => {
    expect(() => guard.canActivate(contextFor({ sub: "key-1", isApiKey: true }))).toThrow(
      ForbiddenException,
    );
    expect(guard.canActivate(contextFor({ sub: "admin-1", isApiKey: false }))).toBe(true);
    expect(guard.canActivate(contextFor({ sub: "admin-1" }))).toBe(true);
    expect(() => guard.canActivate(contextFor(undefined))).toThrow(ForbiddenException);
  });

  it("회원 개인정보 목록·정지, 환불 되돌리기, 견적 쓰기, 손님 연락처·견적 링크·환불 계좌가 나오는 상세 보기에 붙어 있다", () => {
    const guarded: Array<[{ prototype: object }, string[]]> = [
      [
        AdminMemberManagementController,
        [
          "listConsumers",
          "updateConsumerActive",
          "endConsumerLogins",
          "listSellers",
          "updateSellerActive",
          "endSellerLogins",
        ],
      ],
      [AdminManagementController, ["endLogins"]],
      [AdminOrderManagementController, ["getOrder", "revertToRefundPending"]],
      [
        AdminQuoteRequestManagementController,
        ["quotes", "detail", "addStore", "link", "submit", "decline", "chosenNotified", "close"],
      ],
      [AdminStoreEntryRequestManagementController, ["getRequest"]],
      [AdminSellerSegmentManagementController, ["list", "create", "autoAssignBySignupDate"]],
    ];
    for (const [controller, methods] of guarded) {
      for (const method of methods) {
        expect(guardsOf(controller, method), method).toContain(HumanAdminGuard);
      }
    }
  });

  /** 운영 자동화(hq 매일 브리핑·주간 수집·배너·공지·약관 올리기)가 API 키로 쓰는 경로 */
  const automation: Array<[{ name: string; prototype: object }, string[]]> = [
    [AdminOrderManagementController, ["listRefundCandidates"]],
    [AdminQuoteRequestManagementController, ["list"]],
    [AdminStoreManagementController, ["listStores", "getStore"]],
    [AdminStoreEntryRequestManagementController, ["listRequests"]],
    [AdminChatController, ["summary"]],
    [AdminStatisticsController, allHandlers(AdminStatisticsController)],
    [AdminHomeBannerController, allHandlers(AdminHomeBannerController)],
    [AdminNoticeController, ["list", "create", "update"]],
    [AdminTermsController, ["list", "listVersions", "findById", "create"]],
    [AdminUploadController, allHandlers(AdminUploadController)],
    // 자동화가 쓰지 않지만 손님 화면에 공개된 글 목록이라 그대로 둔다
    [AdminQnaController, ["list"]],
  ];

  /** 가드 대신 경로·서비스 안에서 스스로 키를 막거나(관리자·키·신고·대신 입력), 로그인 전·내 계정이라 키와 상관없는 경로 */
  const ownCheck: Array<[{ name: string; prototype: object }, string[]]> = [
    [AdminAuthController, allHandlers(AdminAuthController)],
    [AdminMypageController, allHandlers(AdminMypageController)],
    [AdminApiKeyManagementController, allHandlers(AdminApiKeyManagementController)],
    [AdminManagementController, ["updateConfig", "updateApproval"]],
    [AdminChatController, ["report", "resolve"]],
    [AdminActAsSessionController, ["start", "end"]],
  ];

  it("운영 자동화가 API 키로 쓰는 경로에는 붙지 않는다", () => {
    for (const [controller, methods] of automation) {
      expect(methods.length).toBeGreaterThan(0);
      for (const method of methods) {
        expect(guardsOf(controller, method), method).not.toContain(HumanAdminGuard);
      }
    }
  });

  it("모든 관리자 경로가 셋 중 하나다: 사람 전용 가드 · 자동화가 쓰는 것 · 스스로 확인하는 것(새 경로는 여기 넣어야 통과)", () => {
    const controllers = Reflect.getMetadata("controllers", AdminApiModule) as Array<{
      name: string;
      prototype: object;
    }>;
    expect(controllers.length).toBeGreaterThan(10);
    const listed = new Set(
      [...automation, ...ownCheck].flatMap(([controller, methods]) =>
        methods.map((method) => `${controller.name}.${method}`),
      ),
    );
    const missing = controllers.flatMap((controller) =>
      allHandlers(controller)
        .filter((method) => !guardsOf(controller, method).includes(HumanAdminGuard))
        .map((method) => `${controller.name}.${method}`)
        .filter((name) => !listed.has(name)),
    );
    expect(missing).toEqual([]);
  });
});
