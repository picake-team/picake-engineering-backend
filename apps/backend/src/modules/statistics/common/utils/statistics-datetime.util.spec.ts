import { describe, expect, it } from "vitest";

import {
  countYmdDays,
  mondayOfYmd,
  shiftYmd,
} from "@apps/backend/modules/statistics/common/utils/statistics-datetime.util";

describe("날짜 계산(YYYY-MM-DD)", () => {
  it("shiftYmd: 달·해를 넘어 더하고 뺀다", () => {
    expect(shiftYmd("2027-01-01", -1)).toBe("2026-12-31");
    expect(shiftYmd("2028-02-28", 1)).toBe("2028-02-29");
    expect(shiftYmd("2027-01-05", 0)).toBe("2027-01-05");
  });

  it("countYmdDays: 양 끝을 모두 센다", () => {
    expect(countYmdDays("2027-01-05", "2027-01-05")).toBe(1);
    expect(countYmdDays("2026-12-30", "2027-01-05")).toBe(7);
  });

  it("mondayOfYmd: 그 주의 월요일(일요일은 앞 월요일)", () => {
    expect(mondayOfYmd("2027-01-04")).toBe("2027-01-04"); // 월
    expect(mondayOfYmd("2027-01-06")).toBe("2027-01-04"); // 수
    expect(mondayOfYmd("2027-01-10")).toBe("2027-01-04"); // 일
  });
});
