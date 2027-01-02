import { INDEXNOW } from "@apps/backend/modules/search-notify/constants/search-notify.constants";

type IndexNowSubmission = {
  /** 사이트 주소(`https://picakes.com`) */
  origin: string;
  key: string;
  /** 알릴 화면 경로(`/store/…`). 한 번에 10,000개까지 */
  paths: string[];
};

/**
 * 주소를 한 번에 알린다. 200은 받음, 202는 받았고 열쇠를 확인하는 중이라는 뜻이고 그 밖은 실패다.
 * 받았다고 꼭 검색에 나오는 것은 아니다(검색엔진이 정한다)
 * @returns 응답 코드
 */
export async function submitIndexNow({ origin, key, paths }: IndexNowSubmission): Promise<number> {
  const response = await fetch(INDEXNOW.URL, {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify({
      host: new URL(origin).host,
      key,
      urlList: paths.map((path) => `${origin}${path}`),
    }),
    signal: AbortSignal.timeout(INDEXNOW.TIMEOUT_MS),
  });
  if (response.status !== 200 && response.status !== 202) {
    throw new Error(`indexnow HTTP ${response.status}`);
  }
  return response.status;
}
