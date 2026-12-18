import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { CsvExportForm } from "./CsvExportForm";
import { exportStripeTransactions } from "./stripe-financial-export.functions";
import {
  stripeTransactionKinds,
  stripeTransactionStatuses,
  type StripeFinancialFilter,
} from "./stripe-financial-export";
import { ReportDates } from "./ReportDates";

function label(value: string) {
  const words = value.replaceAll("_", " ");
  return words[0]?.toUpperCase() + words.slice(1);
}

export function AdminStripeFinancialExport({
  sandbox,
  children,
}: React.PropsWithChildren<{ sandbox: boolean }>) {
  const exportTransactions = useServerFn(exportStripeTransactions);
  const [filter, setFilter] = useState<Omit<StripeFinancialFilter, "sandbox">>({
    from: "",
    through: "",
    kind: "all",
    status: "all",
  });
  const payoutId = filter.payoutId?.trim() || undefined;

  const report = payoutId ?? `${filter.from}-${filter.through}`;

  return (
    <CsvExportForm
      filename={`legacyrx-stripe-${sandbox ? "sandbox-" : ""}${report}.csv`}
      getCsv={() => exportTransactions({ data: { ...filter, payoutId, sandbox } })}
    >
      {children}
      <ReportDates
        period={filter}
        zone="UTC"
        disabled={Boolean(payoutId)}
        onChange={(dates) => setFilter({ ...filter, ...dates })}
      />
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1.5 text-sm">
          Transaction type
          <select
            className="order-field"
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
            className="order-field"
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
      </div>
      <label className="grid gap-1.5 text-sm">
        Stripe payout ID (optional)
        <input
          className="order-field"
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
    </CsvExportForm>
  );
}
