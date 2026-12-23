import { describe, expect, it, vi } from "vitest";

import { BusinessService } from "@apps/backend/modules/business/business.service";
import type { KftcApiService } from "@apps/backend/modules/business/services/kftc-api.service";
import type { NtsApiService } from "@apps/backend/modules/business/services/nts-api.service";
import { BUSINESS_ERROR_MESSAGES } from "@apps/backend/modules/business/constants/business.contants";
import { getTestPrisma } from "@apps/backend/test/integration/db";
import { createTestSeller, createTestStore } from "@apps/backend/test/integration/factories";

describe("사업자등록번호 겹침 확인 (integration)", () => {
  it("탈퇴한 사장님은 같은 사업자로 다시 시작할 수 있고, 쓰는 중이거나 정지된 스토어의 번호는 막는다(P-43, 12-23 검토)", async () => {
    const prisma = getTestPrisma();
    const service = new BusinessService(
      {
        verifyBusinessRegistration: vi.fn().mockResolvedValue({ status: "OK" }),
      } as unknown as NtsApiService,
      {} as KftcApiService,
      prisma,
    );
    const seller = await createTestSeller(prisma);
    const store = await createTestStore(prisma, seller.id, { businessNo: "1234567890" });
    const verify = () =>
      service.verifyBusinessRegistration({
        b_no: store.businessNo,
        p_nm: "김사장",
        start_dt: "20260101",
      } as Parameters<BusinessService["verifyBusinessRegistration"]>[0]);
    const taken = BUSINESS_ERROR_MESSAGES.BUSINESS_REGISTRATION_NUMBER_ALREADY_EXISTS;

    await expect(verify()).rejects.toThrow(taken);
    // 정지(운영자가 멈춤)는 탈퇴가 아니라 계속 막는다
    await prisma.seller.update({ where: { id: seller.id }, data: { isActive: false } });
    await expect(verify()).rejects.toThrow(taken);

    await prisma.seller.update({ where: { id: seller.id }, data: { withdrawnAt: new Date() } });
    await expect(verify()).resolves.toEqual({ status: "OK" });
  });
});
