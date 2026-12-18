import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ReportDates } from "./ReportDates";
import { recentReportPeriod } from "./report-period";

describe("report date filters", () => {
  it("separates the Eastern order day from the UTC transaction day", () => {
    const now = new Date("2026-12-18T02:00:00Z");
    expect(recentReportPeriod(1, "ET", now)).toEqual({ from: "2026-12-17", through: "2026-12-17" });
    expect(recentReportPeriod(1, "UTC", now)).toEqual({
      from: "2026-12-18",
      through: "2026-12-18",
    });
  });

  it("counts calendar days inclusively across the daylight saving change", () => {
    expect(recentReportPeriod(7, "ET", new Date("2026-03-10T04:30:00Z"))).toEqual({
      from: "2026-03-04",
      through: "2026-03-10",
    });
  });

  it("highlights only the matching preset and clears it for a custom period", () => {
    const render = (period: { from: string; through: string }) =>
      renderToStaticMarkup(<ReportDates period={period} zone="ET" onChange={vi.fn()} />);
    expect(render(recentReportPeriod(7, "ET")).match(/aria-pressed="true"/g)).toHaveLength(1);
    expect(render({ from: "2024-09-01", through: "2024-09-04" })).not.toContain(
      'aria-pressed="true"',
    );
  });
});
