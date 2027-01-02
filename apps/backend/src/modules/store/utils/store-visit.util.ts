import { createHash } from "crypto";
import { STORE_VISIT_SLOT_MS } from "@apps/backend/modules/store/constants/store-visit.constants";

/**
 * 저장하는 기기 값. 손님 기기의 임의 값을 그대로 두지 않고 스토어마다 다르게 바꿔(sha256),
 * 기록만으로는 같은 기기가 여러 스토어를 오간 길을 이을 수 없게 한다
 */
export function storeVisitorKey(storeId: string, deviceKey: string): string {
  return createHash("sha256")
    .update(`${storeId}:${deviceKey.toLowerCase()}`)
    .digest("hex")
    .slice(0, 32);
}

/** 30분 칸 번호 */
export function storeVisitSlot(at: Date): number {
  return Math.floor(at.getTime() / STORE_VISIT_SLOT_MS);
}

/** 화면을 실행하는 검색 로봇·미리보기 프로그램. "CUBOT" 휴대폰은 사람이다 */
const CRAWLER_PATTERN =
  /(?<!cu)bot\b|crawler|spider|\byeti\/|daumoa|slurp|google-inspectiontool|googleother|facebookexternalhit|kakaotalk-scrap|headlesschrome|lighthouse/i;

/** 사람이 아닌 접속인지(검색 로봇은 화면을 실행해 올 때마다 새 기기로 세졌다) */
export function isCrawlerUserAgent(userAgent: string | undefined): boolean {
  return !!userAgent && CRAWLER_PATTERN.test(userAgent);
}

const PERSON_KEYS = ["phone", "kakaoId", "naverId", "googleId", "appleId"] as const;

/** 같은 사람인지 견주는 칸. 손님·판매자 계정이 같은 카카오·네이버·구글·애플 앱을 써서 같은 사람이면 값이 같다 */
export const PERSON_SELECT = {
  phone: true,
  kakaoId: true,
  naverId: true,
  googleId: true,
  appleId: true,
} as const;

export type PersonIdentity = Record<(typeof PERSON_KEYS)[number], string | null>;

/** 손님 계정과 판매자 계정이 같은 사람인지(사장님이 손님 화면으로 자기 스토어를 본 것) */
export function isSamePerson(a: PersonIdentity, b: PersonIdentity): boolean {
  return PERSON_KEYS.some((key) => !!a[key] && a[key] === b[key]);
}
