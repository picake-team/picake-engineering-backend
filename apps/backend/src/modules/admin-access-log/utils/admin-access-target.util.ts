/** 목록 한 쪽에 담기는 가장 많은 수(PaginationRequestDto) — 본 사람이 빠지지 않게 맞춘다 */
export const ADMIN_ACCESS_TARGETS_MAX = 1000;

/** 목록 응답에서 줄이 들어 있는 칸 이름(채팅 신고만 `reports`) */
const LIST_KEYS = ["data", "reports"] as const;

/**
 * 누구 것을 봤나(고쳤나): 주소에 든 id와 응답에 나온 줄의 id. 회원·주문·견적·스토어 id라 누구인지 찾아갈 수 있다.
 * 이름·전화번호 같은 응답 내용은 꺼내지 않는다.
 */
export function adminAccessTargetIds(
  params: Record<string, unknown> | undefined,
  responseData?: unknown,
): string[] {
  const ids = new Set<string>();
  const add = (value: unknown) => {
    if (typeof value !== "string") return;
    // 경로 값에 %00 같은 글자가 섞이면 기록이 통째로 빠지므로 id에 쓰는 글자만 남긴다
    const id = value.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 64);
    if (id) ids.add(id);
  };
  const addIdOf = (row: unknown) => {
    if (row && typeof row === "object" && "id" in row) add(row.id);
  };

  Object.values(params ?? {}).forEach(add);
  addIdOf(responseData);
  if (responseData && typeof responseData === "object") {
    for (const key of LIST_KEYS) {
      const rows = (responseData as Record<string, unknown>)[key];
      if (Array.isArray(rows)) rows.forEach(addIdOf);
    }
  }
  return [...ids].slice(0, ADMIN_ACCESS_TARGETS_MAX);
}
