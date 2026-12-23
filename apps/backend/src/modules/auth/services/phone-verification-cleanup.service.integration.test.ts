import { describe, expect, it } from "vitest";

import { PhoneVerificationCleanupService } from "@apps/backend/modules/auth/services/phone-verification-cleanup.service";
import { getTestPrisma } from "@apps/backend/test/integration/db";

describe("문자 인증 기록 정리 (integration)", () => {
  it("하루 지난 기록은 인증을 마친 것까지 지우고, 하루 안 것은 남긴다(하루 보낸 횟수를 세야 함)", async () => {
    const prisma = getTestPrisma();
    const now = new Date("2026-12-23T00:00:00.000Z");
    const row = (phone: string, hoursAgo: number, isVerified: boolean) => ({
      phone,
      verificationCode: "123456",
      expiresAt: now,
      isVerified,
      createdAt: new Date(now.getTime() - hoursAgo * 60 * 60 * 1000),
    });
    await prisma.phoneVerification.createMany({
      data: [
        row("01000000001", 25, true),
        row("01000000002", 25, false),
        row("01000000003", 23, true),
        row("01000000004", 1, false),
      ],
    });

    expect(await new PhoneVerificationCleanupService(prisma).purgeOld(now)).toBe(2);
    const left = await prisma.phoneVerification.findMany({ orderBy: { phone: "asc" } });
    expect(left.map((r) => r.phone)).toEqual(["01000000003", "01000000004"]);
  });
});
