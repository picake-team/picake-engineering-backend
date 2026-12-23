const KST_TIME_ZONE = "Asia/Seoul";

/** Asia/Seoul 기준 날짜(YYYY-MM-DD)와 시(0~23). 서버는 UTC로 돌아 `getHours()`를 쓰지 않는다 */
export function kstClock(now: Date): { dateKey: string; hour: number } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: KST_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "";
  return { dateKey: `${get("year")}-${get("month")}-${get("day")}`, hour: Number(get("hour")) };
}
