import { ExecutionContext, ForbiddenException } from "@nestjs/common";
import { GUARDS_METADATA } from "@nestjs/common/constants";
import { describe, expect, it } from "vitest";

import { AdminChatController } from "@apps/backend/apis/admin/controllers/chat-report.controller";
import { AdminHomeBannerController } from "@apps/backend/apis/admin/controllers/home-banner.controller";
import { AdminMemberManagementController } from "@apps/backend/apis/admin/controllers/member-management.controller";
import { AdminNoticeController } from "@apps/backend/apis/admin/controllers/notice.controller";
import { AdminOrderManagementController } from "@apps/backend/apis/admin/controllers/order-management.controller";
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

  it("회원 개인정보 목록·정지, 환불 되돌리기, 견적 쓰기, 사장님 묶음 만들기에 붙어 있다", () => {
    const guarded: Array<[{ prototype: object }, string[]]> = [
      [
        AdminMemberManagementController,
        ["listConsumers", "updateConsumerActive", "listSellers", "updateSellerActive"],
      ],
      [AdminOrderManagementController, ["revertToRefundPending"]],
      [
        AdminQuoteRequestManagementController,
        ["addStore", "link", "submit", "decline", "chosenNotified", "close"],
      ],
      [AdminSellerSegmentManagementController, ["create", "autoAssignBySignupDate"]],
    ];
    for (const [controller, methods] of guarded) {
      for (const method of methods) {
        expect(guardsOf(controller, method), method).toContain(HumanAdminGuard);
      }
    }
  });

  it("운영 자동화가 API 키로 쓰는 경로에는 붙지 않는다(매일 브리핑·주간 수집·배너·약관 올리기)", () => {
    const automation: Array<[{ prototype: object }, string[]]> = [
      [AdminOrderManagementController, ["listRefundCandidates"]],
      [AdminQuoteRequestManagementController, ["list"]],
      [AdminStoreManagementController, ["listStores", "getStore"]],
      [AdminStoreEntryRequestManagementController, ["listRequests"]],
      [AdminChatController, ["summary"]],
      [AdminStatisticsController, allHandlers(AdminStatisticsController)],
      [AdminHomeBannerController, allHandlers(AdminHomeBannerController)],
      [AdminNoticeController, allHandlers(AdminNoticeController)],
      [AdminTermsController, allHandlers(AdminTermsController)],
      [AdminUploadController, allHandlers(AdminUploadController)],
    ];
    for (const [controller, methods] of automation) {
      expect(methods.length).toBeGreaterThan(0);
      for (const method of methods) {
        expect(guardsOf(controller, method), method).not.toContain(HumanAdminGuard);
      }
    }
  });
});
