import { describe, expect, it } from "vitest";

import { SellerBusinessController } from "@apps/backend/apis/seller/controllers/business.controller";
import { SellerStoreController } from "@apps/backend/apis/seller/controllers/store.controller";
import { BUSINESS_CHECK_THROTTLE } from "@apps/backend/modules/business/constants/business.contants";

/** @nestjs/throttler가 경로에 남기는 값(THROTTLER:LIMIT + 이름) */
function limitOf(handler: unknown): unknown {
  return Reflect.getMetadata("THROTTLER:LIMITdefault", handler as object);
}

/**
 * 사업자 확인(국세청·공정위 공공데이터 API)을 부르는 세 경로는 전역 한도(1분 100번)보다 좁게 막는다.
 * 두 API의 하루 한도를 모든 사장님이 같이 써서, 한 사람이 다 쓰면 그날 가게 만들기가 멈춘다(12-23)
 */
describe("사업자 확인 경로 요청 한도", () => {
  it("진위확인·통신판매업 조회·가게 만들기에 같은 한도", () => {
    const business = SellerBusinessController.prototype as unknown as Record<string, unknown>;
    const store = SellerStoreController.prototype as unknown as Record<string, unknown>;
    expect(limitOf(business.verifyBusinessRegistration)).toBe(BUSINESS_CHECK_THROTTLE.limit);
    expect(limitOf(business[findHandler(business, "OnlineTrading")])).toBe(
      BUSINESS_CHECK_THROTTLE.limit,
    );
    expect(limitOf(store.createStore)).toBe(BUSINESS_CHECK_THROTTLE.limit);
  });
});

function findHandler(proto: Record<string, unknown>, part: string): string {
  const name = Object.getOwnPropertyNames(proto).find((key) => key.includes(part));
  if (!name) throw new Error(`no handler with ${part}`);
  return name;
}
