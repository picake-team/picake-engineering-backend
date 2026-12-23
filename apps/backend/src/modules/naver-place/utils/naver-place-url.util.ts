import {
  NAVER_PLACE_HOSTS,
  NAVER_SHORT_URL_HOST,
} from "@apps/backend/modules/naver-place/constants/naver-place.constants";

/** 플레이스 ID: 숫자만 (네이버는 7~12자리 정도를 쓴다) */
export const NAVER_PLACE_ID_REGEX = /^\d{5,15}$/;

/** URL 경로에서 `/place/{id}` 또는 `/{업종}/{id}` 형태의 ID를 찾는다 */
const PLACE_ID_IN_PATH_REGEX = /\/[a-z]+\/(\d{5,15})(?:\/|$)/;

/**
 * 입력 문자열을 URL로 해석한다. 스킴이 없으면 https를 붙인다.
 */
export function parseNaverUrl(input: string): URL | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  try {
    return new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
  } catch {
    return null;
  }
}

/**
 * 붙여 넣은 글에서 네이버 주소만 꺼낸다. 네이버 지도 앱 "공유"로 복사하면 "[네이버 지도] 가게 이름 주소 https://naver.me/…"처럼
 * 글과 함께 오고, 한 줄 칸에 붙여 넣으면 줄바꿈도 사라진다. 그대로 읽히거나 글 속에 주소가 없으면 받은 그대로.
 */
export function pickNaverLink(text: string): string {
  const trimmed = text.trim();
  if (extractNaverPlaceId(trimmed) || extractNaverShortCode(trimmed)) return trimmed;
  return trimmed.match(/https?:\/\/[^\s가-힣]+/i)?.[0] ?? trimmed;
}

/** 단축 링크 코드: 영문·숫자만 (예: naver.me/xAbCdEf 의 xAbCdEf) */
export const NAVER_SHORT_CODE_REGEX = /^[A-Za-z0-9]{1,30}$/;

/**
 * 네이버 지도 공유 단축 링크(naver.me)에서 코드를 꺼낸다. 단축 링크가 아니면 null.
 * 요청 주소는 이 코드로만 다시 만들어, 입력한 주소로 직접 요청하지 않는다.
 */
export function extractNaverShortCode(input: string): string | null {
  const url = parseNaverUrl(input);
  if (url?.hostname !== NAVER_SHORT_URL_HOST) return null;
  const code = url.pathname.split("/").filter(Boolean)[0];
  return code && NAVER_SHORT_CODE_REGEX.test(code) ? code : null;
}

/**
 * 네이버 플레이스 링크(또는 숫자 ID)에서 플레이스 ID를 꺼낸다.
 * 단축 링크(naver.me)는 리다이렉트를 따라간 뒤의 URL로 다시 호출해야 한다.
 *
 * 지원 형태:
 * - 1855763938
 * - https://map.naver.com/p/entry/place/1855763938?lng=...
 * - https://map.naver.com/p/search/케이크/place/1855763938
 * - https://m.place.naver.com/restaurant/1855763938/home
 * - https://pcmap.place.naver.com/place/1855763938
 * - https://map.naver.com/?app=Y&pinType=site&pinId=1855763938 (지도 앱 공유 링크가 넘어가는 주소)
 */
export function extractNaverPlaceId(input: string): string | null {
  const trimmed = input.trim();
  if (NAVER_PLACE_ID_REGEX.test(trimmed)) return trimmed;

  const url = parseNaverUrl(trimmed);
  if (!url || !NAVER_PLACE_HOSTS.includes(url.hostname)) return null;

  const match = url.pathname.match(PLACE_ID_IN_PATH_REGEX);
  if (match) return match[1];

  // 지도 앱 공유 링크(naver.me)가 넘어가는 형식: https://map.naver.com/?pinType=site&pinId=123456
  // 예전 형식: https://m.map.naver.com/siteview.naver?code=123456
  const pinType = url.searchParams.get("pinType");
  const pinId =
    pinType === null || pinType === "site" || pinType === "place"
      ? url.searchParams.get("pinId")
      : null;
  const code = pinId ?? url.searchParams.get("code") ?? url.searchParams.get("id");
  return code && NAVER_PLACE_ID_REGEX.test(code) ? code : null;
}
