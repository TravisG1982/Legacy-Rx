import { RefreshCw, Search } from "lucide-react";
import { getRouteApi } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { AdminOrderExport } from "./AdminOrderExport";
import { OrderRows } from "./OrderRows";
import { AdminOrderSummary } from "./AdminOrderSummary";
import { defaultAdminOrderFilter, type AdminOrderPage } from "./admin-orders.functions";
import { useAdminOrders } from "./use-admin-orders";
import { ADMIN_ORDER_FILTERS } from "@/features/orders/order-progress";

const route = getRouteApi("/admin/orders");

export function OrdersPage() {
  const initial = route.useLoaderData();
  if (!initial) return <p>Order access is not assigned to this account.</p>;
  return (
    <>
      <h1 className="mb-5 text-2xl font-semibold">Orders</h1>
      <AdminOrderSummary initial={initial.summary} initialPeriod={initial.period} />
      <OrdersTable initial={initial.orders} />
    </>
  );
}

function OrdersTable({ initial }: { initial: AdminOrderPage }) {
  const { page, filter, busy, error, load, onDialogChange } = useAdminOrders(initial);
  const {
    orders,
    hasNextPage,
    sandboxAvailable,
    liveRefunds,
    visitDiagnosticsUnavailable,
    canExport,
    canManageNotes,
    canExportTransactions,
  } = page;
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState(defaultAdminOrderFilter.status);
  const sandbox = filter.sandbox === true;

  function searchOrders(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!busy) void load({ search, status, page: 1, sandbox });
  }

  return (
    <>
      <div className="order-toolbar mb-4" aria-busy={busy}>
        <form
          id="order-search"
          className="flex min-w-0 flex-wrap items-end gap-3 sm:gap-4"
          onSubmit={searchOrders}
        >
          <label className="grid min-w-0 flex-1 basis-full gap-1.5 text-sm text-ink sm:basis-40">
            Find an order
            <input
              type="search"
              value={search}
              maxLength={120}
              autoComplete="off"
              placeholder="Order # or email"
              className="order-field"
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
          {sandboxAvailable && (
            <label className="grid min-w-0 gap-1.5 text-sm text-ink">
              View
              <select
                value={sandbox ? "test" : "customers"}
                className="order-field"
                disabled={busy}
                onChange={(event) => {
                  setSearch("");
                  setStatus("all");
                  void load({ ...defaultAdminOrderFilter, sandbox: event.target.value === "test" });
                }}
              >
                <option value="customers">Customers</option>
                <option value="test">Sandbox</option>
              </select>
            </label>
          )}
          <label className="grid min-w-0 flex-1 gap-1.5 text-sm text-ink sm:w-60 sm:flex-none">
            Status
            <select
              value={status}
              className="order-field"
              onChange={(event) => {
                const selected = ADMIN_ORDER_FILTERS.find(
                  ([value]) => value === event.target.value,
                );
                if (selected) setStatus(selected[0]);
              }}
            >
              {ADMIN_ORDER_FILTERS.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        </form>
        <div className="flex max-w-full flex-wrap items-center gap-2 sm:gap-3">
          <button form="order-search" type="submit" className="btn btn-ghost" disabled={busy}>
            <Search size={16} aria-hidden="true" />
            Search
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            disabled={busy}
            onClick={() => void load(filter)}
          >
            <RefreshCw
              size={16}
              aria-hidden="true"
              className={busy ? "motion-safe:animate-spin" : undefined}
            />
            Refresh
          </button>
          {canExport && !error && (
            <AdminOrderExport
              key={String(sandbox)}
              sandbox={sandbox}
              canExportTransactions={canExportTransactions}
              disabled={busy}
            />
          )}
        </div>
      </div>
      {filter.status === "paid_intake_unconfirmed" && (
        <p className="lx-muted mb-3 text-sm">
          No intake submission, completed consultation or prescription is recorded for these orders.
        </p>
      )}
      {!error && visitDiagnosticsUnavailable && (
        <p role="status" className="lx-muted mb-3 text-sm">
          Beluga visit diagnostics are temporarily unavailable.
        </p>
      )}
      {busy && (
        <p role="status" className="sr-only">
          Loading orders…
        </p>
      )}
      {error ? (
        <p role="alert">Could not load orders. Please try again.</p>
      ) : (
        <>
          {orders.length === 0 ? (
            <p role="status">No orders match these filters.</p>
          ) : (
            <OrderRows
              orders={orders}
              sandbox={sandbox}
              liveRefunds={liveRefunds}
              notes={canManageNotes}
              disabled={busy}
              onDialogChange={onDialogChange}
            />
          )}
          {(filter.page > 1 || hasNextPage) && (
            <nav aria-label="Order pages" className="mt-4 flex items-center justify-end gap-3">
              <button
                type="button"
                className="btn btn-ghost"
                disabled={busy || filter.page <= 1}
                onClick={() => void load({ ...filter, page: filter.page - 1 })}
              >
                Previous
              </button>
              <span className="text-sm" aria-live="polite">
                Page {filter.page}
              </span>
              <button
                type="button"
                className="btn btn-ghost"
                disabled={busy || !hasNextPage}
                onClick={() => void load({ ...filter, page: filter.page + 1 })}
              >
                Next
              </button>
            </nav>
          )}
        </>
      )}
    </>
  );
}
