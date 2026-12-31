import { describe, expect, it } from "vitest";

import {
  ADMIN_ACCESS_TARGETS_MAX,
  adminAccessTargetIds,
} from "@apps/backend/modules/admin-access-log/utils/admin-access-target.util";

describe("adminAccessTargetIds — 누구 것을 봤나", () => {
  it("주소의 id와 응답 줄의 id를 모으고(겹치면 한 번), 이름·번호는 꺼내지 않는다", () => {
    expect(
      adminAccessTargetIds({ id: "order-1" }, { id: "order-1", phone: "01000000000" }),
    ).toEqual(["order-1"]);
    expect(
      adminAccessTargetIds(
        {},
        { data: [{ id: "c1", name: "김손님" }, { id: "c2" }], meta: { page: 1 } },
      ),
    ).toEqual(["c1", "c2"]);
    // 채팅 신고 목록
    expect(adminAccessTargetIds(undefined, { reports: [{ id: "r1" }] })).toEqual(["r1"]);
  });

  it("id가 없는 응답(통계·알림 글)이나 실패는 주소의 id만", () => {
    expect(adminAccessTargetIds({}, { data: [1, null, { count: 3 }] })).toEqual([]);
    expect(adminAccessTargetIds({}, undefined)).toEqual([]);
    expect(adminAccessTargetIds({ id: "c9" })).toEqual(["c9"]);
  });

  it("DB가 거절하는 글자는 빼고, 한 쪽에 담기는 수를 넘기지 않는다", () => {
    expect(adminAccessTargetIds({ id: "a\u0000b/../c", other: "\u0000" })).toEqual(["abc"]);
    const rows = Array.from({ length: ADMIN_ACCESS_TARGETS_MAX + 5 }, (_, i) => ({ id: `c${i}` }));
    expect(adminAccessTargetIds({}, { data: rows })).toHaveLength(ADMIN_ACCESS_TARGETS_MAX);
  });
});
