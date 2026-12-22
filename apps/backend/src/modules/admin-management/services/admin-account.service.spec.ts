import { describe, expect, it, vi } from "vitest";

import { ADMIN_MANAGEMENT_ERROR_MESSAGES } from "@apps/backend/modules/admin-management/constants/admin-management.constants";
import { AdminAccountService } from "@apps/backend/modules/admin-management/services/admin-account.service";

function makeService(updatedCount: number) {
  const prisma = {
    admin: {
      findUnique: vi.fn().mockResolvedValue({ id: "admin-2", approvalStatus: "PENDING" }),
      updateMany: vi.fn().mockResolvedValue({ count: updatedCount }),
      findUniqueOrThrow: vi.fn().mockResolvedValue({ id: "admin-2", approvalStatus: "APPROVED" }),
      // 예전 코드가 쓰던 조건 없는 쓰기 — 불리면 그대로 덮어쓴 것
      update: vi.fn().mockResolvedValue({ id: "admin-2", approvalStatus: "REJECTED" }),
    },
  };
  return { service: new AdminAccountService(prisma as never), prisma };
}

describe("관리자 가입 승인·거절(12-22 검토: 동시에 누르면 나중 것이 덮던 것)", () => {
  it("읽은 뒤 그사이 다른 관리자가 먼저 처리했으면 덮어쓰지 않고 '이미 처리' 오류", async () => {
    const { service, prisma } = makeService(0);
    await expect(
      service.updateApproval("admin-2", { approvalStatus: "REJECTED" } as never),
    ).rejects.toThrow(ADMIN_MANAGEMENT_ERROR_MESSAGES.APPROVAL_ALREADY_PROCESSED);
    expect(prisma.admin.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "admin-2", approvalStatus: "PENDING" } }),
    );
    expect(prisma.admin.update).not.toHaveBeenCalled();
  });

  it("기다리는 중이면 바꾸고 바뀐 계정을 돌려준다", async () => {
    const { service } = makeService(1);
    await expect(
      service.updateApproval("admin-2", { approvalStatus: "APPROVED" } as never),
    ).resolves.toEqual({ id: "admin-2", approvalStatus: "APPROVED" });
  });
});
