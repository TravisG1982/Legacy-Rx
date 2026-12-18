export type ReportPeriod = { from: string; through: string };
export type ReportZone = "ET" | "UTC";

const easternDate = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

function easternDay(now: Date) {
  const parts = easternDate.formatToParts(now);
  return ["year", "month", "day"]
    .map((field) => parts.find(({ type }) => type === field)?.value)
    .join("-");
}

export function recentReportPeriod(days: number, zone: ReportZone, now = new Date()): ReportPeriod {
  // Count inclusive calendar days in the report's time zone, even across a DST change.
  const through = zone === "ET" ? easternDay(now) : now.toISOString().slice(0, 10);
  const start = new Date(through + "T00:00:00Z");
  start.setUTCDate(start.getUTCDate() - days + 1);
  return { from: start.toISOString().slice(0, 10), through };
}
