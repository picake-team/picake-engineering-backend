import { BadRequestException } from "@nestjs/common";
import { describe, expect, it } from "vitest";

import {
  assertStatisticsPeriod,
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

  it("assertStatisticsPeriod: 거꾸로이거나 2000년 앞·한 해 뒤를 넘는 기간은 막는다(먼 날짜는 날마다 세다가 끝나지 않는다)", () => {
    const check = (start: string, end: string) => () =>
      assertStatisticsPeriod(start, end, new Date("2027-01-02T00:00:00+09:00"));
    expect(check("2000-01-01", "2028-01-03")).not.toThrow();
    expect(check("2027-01-02", "2027-01-02")).not.toThrow();
    for (const [start, end] of [
      ["2027-01-03", "2027-01-02"],
      ["1999-12-31", "2027-01-02"],
      ["2027-01-02", "2028-01-04"],
      ["9999-12-30", "9999-12-31"],
    ]) {
      expect(check(start, end)).toThrow(BadRequestException);
    }
  });
});
