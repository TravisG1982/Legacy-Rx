import { Download } from "lucide-react";
import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Dialog, DialogTrigger } from "@/components/ui/dialog";
import { ORDER_FILTERS } from "@/features/orders/order-progress";
import { AdminStripeFinancialExport } from "./AdminStripeFinancialExport";
import { exportAdminOrders, type OrderExportFilter } from "./admin-order-export.functions";
import { ReportDates } from "./ReportDates";
import { CsvExportForm } from "./CsvExportForm";
import { OrderDialogContent } from "./OrderDialogContent";
import type { AdminOrderPage } from "./admin-orders.functions";

const reports = [
  ["orders", "Customer orders"],
  ["stripe_references", "Stripe order references"],
  ["transactions", "Stripe transactions"],
] as const;

export function AdminOrderExport({
  sandbox,
  disabled,
  canExportTransactions,
}: Pick<AdminOrderPage, "canExportTransactions"> & { sandbox: boolean; disabled: boolean }) {
  const [selectedReport, setSelectedReport] = useState<(typeof reports)[number][0]>("orders");
  const available = reports.filter(([id]) => id !== "transactions" || canExportTransactions);
  const report = sandbox
    ? "transactions"
    : (available.find(([id]) => id === selectedReport)?.[0] ?? "orders");
  if (sandbox && !canExportTransactions) return null;
  const selector = !sandbox && (
    <label className="grid gap-1.5">
      Report
      <select
        className="order-field"
        value={report}
        onChange={(event) => {
          const option = available.find(([id]) => id === event.target.value);
          if (option) setSelectedReport(option[0]);
        }}
      >
        {available.map(([id, label]) => (
          <option value={id} key={id}>
            {label}
          </option>
        ))}
      </select>
    </label>
  );
  return (
    <Dialog>
      <DialogTrigger asChild>
        <button type="button" className="btn btn-ghost" disabled={disabled}>
          <Download size={16} aria-hidden="true" />
          Export
        </button>
      </DialogTrigger>
      <OrderDialogContent
        variant="export"
        title="Export CSV"
        description={
          sandbox
            ? "Stripe Sandbox transactions only."
            : "Customer reports exclude Sandbox activity."
        }
      >
        {report === "transactions" ? (
          <AdminStripeFinancialExport sandbox={sandbox}>{selector}</AdminStripeFinancialExport>
        ) : (
          <OrderReport format={report}>{selector}</OrderReport>
        )}
      </OrderDialogContent>
    </Dialog>
  );
}

function OrderReport({
  format,
  children,
}: React.PropsWithChildren<{ format: NonNullable<OrderExportFilter["format"]> }>) {
  const exportOrders = useServerFn(exportAdminOrders);
  const [filter, setFilter] = useState<OrderExportFilter>({ from: "", through: "", status: "all" });
  const report = format === "orders" ? "orders" : "stripe-references";

  return (
    <CsvExportForm
      key={format}
      filename={`legacyrx-${report}-${filter.from}-${filter.through}.csv`}
      getCsv={() =>
        exportOrders({
          data: { ...filter, format, status: format === "orders" ? filter.status : "all" },
        })
      }
    >
      {children}
      <ReportDates
        period={filter}
        zone="ET"
        onChange={(dates) => setFilter({ ...filter, ...dates })}
      />
      {format === "orders" ? (
        <label className="grid gap-1.5">
          Order status
          <select
            className="order-field"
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
      ) : (
        <p className="m-0 text-muted-foreground">
          Match by Payment Intent ID in the{" "}
          <a
            href="https://dashboard.stripe.com/reports/balance"
            target="_blank"
            rel="noreferrer"
            className="underline"
          >
            Stripe Balance report
          </a>
          .
        </p>
      )}
    </CsvExportForm>
  );
}
