import { useServerFn } from "@tanstack/react-start";
import { useState, type FormEvent } from "react";
import {
  exportAdminOrders,
  type OrderExportFilter,
} from "@/features/admin/orders/admin-order-export.functions";
import { ORDER_FILTERS } from "@/features/orders/order-progress";
import { downloadCsv } from "./download-csv";

export function AdminOrderExport() {
  const exportOrders = useServerFn(exportAdminOrders);
  const [filter, setFilter] = useState<OrderExportFilter>({ from: "", through: "", status: "all" });
  const [busy, setBusy] = useState<NonNullable<OrderExportFilter["format"]>>();
  const [error, setError] = useState("");

  async function download(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    const format =
      submitter instanceof HTMLButtonElement && submitter.value === "stripe_references"
        ? "stripe_references"
        : "orders";
    setBusy(format);
    setError("");
    try {
      const csv = await exportOrders({ data: { ...filter, format } });
      downloadCsv(
        csv,
        `legacyrx-${format === "orders" ? "orders" : "stripe-references"}-${filter.from}-${filter.through}.csv`,
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not export orders.");
    } finally {
      setBusy(undefined);
    }
  }

  return (
    <section className="mb-5 rounded-lg border border-line bg-white p-4" aria-label="Order export">
      <form className="flex flex-wrap items-end gap-3" onSubmit={(event) => void download(event)}>
        <label className="grid gap-1.5 text-sm">
          Export from (ET)
          <input
            className="rounded-md border border-line px-3 py-2"
            type="date"
            required
            value={filter.from}
            max={filter.through || undefined}
            onChange={(event) => setFilter({ ...filter, from: event.target.value })}
          />
        </label>
        <label className="grid gap-1.5 text-sm">
          Export through (ET)
          <input
            className="rounded-md border border-line px-3 py-2"
            type="date"
            required
            value={filter.through}
            min={filter.from || undefined}
            onChange={(event) => setFilter({ ...filter, through: event.target.value })}
          />
        </label>
        <label className="grid gap-1.5 text-sm">
          Export status
          <select
            className="rounded-md border border-line px-3 py-2"
            value={filter.status}
            onChange={(event) => {
              const selected = ORDER_FILTERS.find(([value]) => value === event.target.value);
              if (selected) setFilter({ ...filter, status: selected[0] });
            }}
          >
            {ORDER_FILTERS.map(([value, label]) => (
              <option value={value} key={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" className="btn btn-ghost" disabled={Boolean(busy)}>
          {busy === "orders" ? "Exporting…" : "Export orders CSV"}
        </button>
        <button
          type="submit"
          className="btn btn-ghost"
          disabled={Boolean(busy)}
          value="stripe_references"
        >
          {busy === "stripe_references" ? "Exporting…" : "Export Stripe order references"}
        </button>
      </form>
      <p className="lx-muted mt-2 text-sm">
        For reconciliation, match the order references to the itemized{" "}
        <a
          href="https://dashboard.stripe.com/reports/balance"
          target="_blank"
          rel="noreferrer"
          className="underline"
        >
          Stripe Balance report
        </a>{" "}
        by Payment Intent ID.
      </p>
      {error && (
        <p role="alert" className="mt-2 text-sm">
          {error}
        </p>
      )}
    </section>
  );
}
