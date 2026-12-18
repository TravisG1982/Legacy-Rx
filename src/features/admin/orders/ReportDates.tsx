import { recentReportPeriod, type ReportPeriod, type ReportZone } from "./report-period";

const presets = [
  [1, "Today"],
  [7, "Last 7 days"],
  [30, "Last 30 days"],
] as const;

export function ReportDates({
  period,
  zone,
  disabled,
  onChange,
  onPreset = onChange,
}: {
  period: ReportPeriod;
  zone: ReportZone;
  disabled?: boolean;
  onChange: (period: ReportPeriod) => void;
  onPreset?: (period: ReportPeriod) => void;
}) {
  return (
    <>
      <div
        className="flex flex-wrap gap-1 rounded-xl border border-ink/20 bg-white p-1"
        role="group"
        aria-label="Date range"
      >
        {presets.map(([days, label]) => {
          const range = recentReportPeriod(days, zone);
          return (
            <button
              key={days}
              type="button"
              disabled={disabled}
              aria-pressed={period.from === range.from && period.through === range.through}
              className="min-h-8 rounded-lg px-1.5 text-xs font-medium text-ink hover:bg-burgundy/5 aria-pressed:bg-burgundy aria-pressed:text-white disabled:opacity-50 sm:px-2.5 sm:text-sm"
              onClick={() => onPreset(recentReportPeriod(days, zone))}
            >
              {label}
            </button>
          );
        })}
      </div>
      <div className="report-dates grid min-w-0 grid-cols-2 gap-2">
        {(["from", "through"] as const).map((key) => (
          <label key={key} className="grid min-w-0 gap-1 text-xs font-medium text-ink/80">
            {key === "from" ? "From" : "Through"} ({zone})
            <input
              type="date"
              className="order-field"
              required
              disabled={disabled}
              value={period[key]}
              max={key === "from" ? period.through || undefined : undefined}
              min={key === "through" ? period.from || undefined : undefined}
              onChange={(e) =>
                onChange({ from: period.from, through: period.through, [key]: e.target.value })
              }
            />
          </label>
        ))}
      </div>
    </>
  );
}
