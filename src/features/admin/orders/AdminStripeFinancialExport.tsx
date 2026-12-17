import { useServerFn } from "@tanstack/react-start";
import { useState, type FormEvent } from "react";
import { downloadCsv } from "./download-csv";
import { exportStripeTransactions } from "./stripe-financial-export.functions";
import {
  stripeTransactionKinds,
  stripeTransactionStatuses,
  type StripeFinancialFilter,
} from "./stripe-financial-export";

const datePresets = [
  [1, "Today"],
  [7, "Last 7 days"],
  [30, "Last 30 days"],
] as const;

function label(value: string) {
  const words = value.replaceAll("_", " ");
  return words[0]?.toUpperCase() + words.slice(1);
}

export function AdminStripeFinancialExport({ sandbox }: { sandbox: boolean }) {
  const exportTransactions = useServerFn(exportStripeTransactions);
  const [filter, setFilter] = useState<Omit<StripeFinancialFilter, "sandbox">>({
    from: "",
    through: "",
    kind: "all",
    status: "all",
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const payoutId = filter.payoutId?.trim() || undefined;

  function selectRecentDates(days: number) {
    const today = new Date();
    const through = today.toISOString().slice(0, 10);
    today.setUTCDate(today.getUTCDate() - days + 1);
    setFilter((current) => ({ ...current, from: today.toISOString().slice(0, 10), through }));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const csv = await exportTransactions({ data: { ...filter, payoutId, sandbox } });
      const report = payoutId ?? `${filter.from}-${filter.through}`;
      downloadCsv(csv, `legacyrx-stripe-${sandbox ? "sandbox-" : ""}${report}.csv`);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not export Stripe transactions.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      className="mb-5 rounded-lg border border-line bg-white p-4"
      aria-label="Stripe transaction export"
    >
      <h2 className="mb-3 text-lg font-semibold">
        {sandbox ? "Stripe Sandbox transactions" : "Stripe transactions"}
      </h2>
      <div className="mb-3 flex flex-wrap gap-2">
        {datePresets.map(([days, text]) => (
          <button
            key={days}
            type="button"
            className="btn btn-ghost"
            disabled={Boolean(payoutId)}
            onClick={() => selectRecentDates(days)}
          >
            {text}
          </button>
        ))}
      </div>
      <form className="flex flex-wrap items-end gap-3" onSubmit={submit}>
        <label className="grid gap-1.5 text-sm">
          Transactions from (UTC)
          <input
            className="rounded-md border border-line px-3 py-2"
            type="date"
            required={!payoutId}
            disabled={Boolean(payoutId)}
            value={filter.from}
            max={filter.through || undefined}
            onChange={(event) => setFilter({ ...filter, from: event.target.value })}
          />
        </label>
        <label className="grid gap-1.5 text-sm">
          Transactions through (UTC)
          <input
            className="rounded-md border border-line px-3 py-2"
            type="date"
            required={!payoutId}
            disabled={Boolean(payoutId)}
            value={filter.through}
            min={filter.from || undefined}
            onChange={(event) => setFilter({ ...filter, through: event.target.value })}
          />
        </label>
        <label className="grid gap-1.5 text-sm">
          Transaction type
          <select
            className="rounded-md border border-line px-3 py-2"
            value={filter.kind}
            onChange={(event) => {
              const kind = stripeTransactionKinds.find((value) => value === event.target.value);
              if (kind) setFilter({ ...filter, kind });
            }}
          >
            {stripeTransactionKinds.map((kind) => (
              <option key={kind} value={kind}>
                {kind === "all" ? "All types" : label(kind)}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1.5 text-sm">
          Transaction status
          <select
            className="rounded-md border border-line px-3 py-2"
            value={filter.status}
            onChange={(event) => {
              const status = stripeTransactionStatuses.find(
                (value) => value === event.target.value,
              );
              if (status) setFilter({ ...filter, status });
            }}
          >
            {stripeTransactionStatuses.map((status) => (
              <option key={status} value={status}>
                {status === "all" ? "All statuses" : label(status)}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1.5 text-sm">
          Stripe payout ID (optional)
          <input
            className="rounded-md border border-line px-3 py-2"
            type="text"
            autoComplete="off"
            spellCheck={false}
            placeholder="po_…"
            pattern="po_[A-Za-z0-9]+"
            maxLength={128}
            value={filter.payoutId ?? ""}
            onChange={(event) => setFilter({ ...filter, payoutId: event.target.value })}
          />
        </label>
        <button className="btn btn-ghost" type="submit" disabled={busy}>
          {busy ? "Exporting…" : "Export Stripe transactions CSV"}
        </button>
      </form>
      {error && (
        <p className="mt-2 text-sm text-destructive" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
