import { describe, expect, it } from "vitest";

import { StoreMapPickupPeriodKind } from "@apps/backend/modules/store/constants/store.constants";
import {
  businessCalendarStateFromStoreRow,
  normalizeWeekdayHoursFromJson,
  pickupFitsBusinessCalendarState,
  storeRowMatchesMapPickupFilter,
  type StoreBusinessCalendarRow,
} from "@apps/backend/modules/store/utils/store-business-calendar.util";

// 월요일 휴무, 평일 11:00~19:00, 토·일 10:00~15:00. 2027-01-09는 토요일, 01-10은 일요일, 01-11은 월요일
const row: StoreBusinessCalendarRow = {
  weeklyClosedWeekdays: [1],
  standardOpenTime: "11:00",
  standardCloseTime: "19:00",
  weekdayHours: [
    { weekday: 6, openTime: "10:00", closeTime: "15:00" },
    { weekday: 0, openTime: "10:00", closeTime: "15:00" },
  ],
  businessCalendarOverrides: [
    { date: "2027-01-10", isOpen: true, openTime: "13:00", closeTime: "18:00" },
  ],
};

const opensAt = (kst: string, store = row) =>
  pickupFitsBusinessCalendarState(
    new Date(`${kst}:00+09:00`),
    businessCalendarStateFromStoreRow(store),
  );

describe("요일마다 다른 영업시간", () => {
  it("적어 둔 요일은 그 시간, 나머지는 표준 영업시간", () => {
    expect(opensAt("2027-01-09T10:00")).toBe(true);
    expect(opensAt("2027-01-09T15:00")).toBe(false); // 끝나는 시각은 픽업할 수 없다
    expect(opensAt("2027-01-08T10:00")).toBe(false);
    expect(opensAt("2027-01-08T18:30")).toBe(true);
  });

  it("그날만 바꾼 것과 쉬는 요일이 먼저다", () => {
    expect(opensAt("2027-01-10T10:00")).toBe(false);
    expect(opensAt("2027-01-10T17:30")).toBe(true);
    const closedSaturday = { ...row, weeklyClosedWeekdays: [6] };
    expect(opensAt("2027-01-09T11:00", closedSaturday)).toBe(false);
  });

  it("지도의 날짜·오전·오후 거르기도 그 요일 시간으로 본다", () => {
    const { MORNING, AFTERNOON, FULLDAY } = StoreMapPickupPeriodKind;
    const mornings = {
      ...row,
      weekdayHours: [{ weekday: 6, openTime: "09:00", closeTime: "12:00" }],
    };
    expect(storeRowMatchesMapPickupFilter(mornings, "2027-01-09", MORNING)).toBe(true);
    expect(storeRowMatchesMapPickupFilter(mornings, "2027-01-09", AFTERNOON)).toBe(false);
    expect(storeRowMatchesMapPickupFilter(mornings, "2027-01-08", AFTERNOON)).toBe(true);
    expect(storeRowMatchesMapPickupFilter(row, "2027-01-09", FULLDAY)).toBe(true);
    expect(storeRowMatchesMapPickupFilter(row, "2027-01-11", FULLDAY)).toBe(false);
  });

  it("저장된 모양이 틀리면 그 요일만 버린다", () => {
    expect(
      normalizeWeekdayHoursFromJson([
        { weekday: 7, openTime: "10:00", closeTime: "15:00" },
        { weekday: 2, openTime: "10:15", closeTime: "15:00" },
        { weekday: 3, openTime: "10:00" },
        null,
        { weekday: 6, openTime: "10:00", closeTime: "15:00" },
      ]),
    ).toEqual([{ weekday: 6, openTime: "10:00", closeTime: "15:00" }]);
    expect(normalizeWeekdayHoursFromJson({})).toEqual([]);
  });
});
