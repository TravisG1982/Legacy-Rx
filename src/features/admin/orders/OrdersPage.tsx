import { getRouteApi } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState, type FormEvent } from "react";
import { AdminOrderExport } from "./AdminOrderExport";
import { AdminOrderNotes } from "./AdminOrderNotes";
import { AdminOrderSummary } from "./AdminOrderSummary";
import { AdminStripeFinancialExport } from "./AdminStripeFinancialExport";
import { AdminOrderRefund } from "./AdminOrderRefund";
import { ClinicalProgress, PaymentProgress } from "@/features/orders/OrderProgress";
import { FulfillmentProgress } from "@/features/orders/FulfillmentProgress";
import { useVisibleOrderRefresh } from "@/features/orders/use-visible-order-refresh";
import { belugaCreationErrorLabel } from "@/integrations/beluga/beluga-visit-diagnostics";
import { hasAdminPermission } from "../admin-policy";
import {
  defaultAdminOrderFilter,
  listAdminOrders,
  refreshAdminOrderProgress,
  type AdminOrderFilter,
} from "./admin-orders.functions";
import {
  ADMIN_ORDER_FILTERS,
  orderMoney,
  orderStatusLabel,
} from "@/features/orders/order-progress";

const adminRoute = getRouteApi("/admin");
const route = getRouteApi("/admin/orders");

const orderDate = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeZone: "America/New_York",
});
const visitAttemptDate = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeStyle: "medium",
  hourCycle: "h23",
  timeZone: "UTC",
});

type OrderPage = Awaited<ReturnType<typeof listAdminOrders>>;

function VisitIssue({ issue }: { issue: NonNullable<OrderPage["orders"][number]["visitIssue"]> }) {
  const missingLink = issue.creation_status === "created";
  const reason = belugaCreationErrorLabel(issue.creation_error_code);
  return (
    <div className="mt-2 rounded-md border border-line bg-cream-warm p-2 text-xs">
      <p className="font-semibold">
        {missingLink ? "Intake link needs review" : "Beluga visit creation needs review"}
      </p>
      <p className="lx-muted">
        {reason ??
          (missingLink
            ? "A confirmed visit is missing its intake link."
            : "Creation result unavailable.")}
      </p>
      {issue.creation_attempted_at && (
        <p className="lx-muted">
          Attempted{" "}
          <time dateTime={issue.creation_attempted_at}>
            {visitAttemptDate.format(new Date(issue.creation_attempted_at))} UTC
          </time>
        </p>
      )}
    </div>
  );
}

export function OrdersPage() {
  const initial = route.useLoaderData();
  const admin = adminRoute.useLoaderData();
  if (!initial) return <p>Order access is not assigned to this account.</p>;
  return (
    <>
      <h1 className="mb-5 text-2xl font-semibold">Orders</h1>
      <AdminOrderSummary initial={initial.summary} initialPeriod={initial.period} />
      <OrdersTable
        initial={initial.orders}
        canExport={hasAdminPermission(admin, "export_orders")}
        canManageNotes={hasAdminPermission(admin, "manage_order_notes")}
      />
    </>
  );
}

function OrdersTable({
  initial,
  canExport,
  canManageNotes,
}: {
  initial: OrderPage;
  canExport: boolean;
  canManageNotes: boolean;
}) {
  const listOrders = useServerFn(listAdminOrders);
  const refreshProgress = useServerFn(refreshAdminOrderProgress);
  const [result, setResult] = useState<{ filter: AdminOrderFilter; data: OrderPage }>();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState(defaultAdminOrderFilter.status);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const filter = result?.filter ?? defaultAdminOrderFilter;
  const base = result?.data ?? initial;
  const sandbox = filter.sandbox === true;
  const [refresh, setRefresh] = useState<{
    base: OrderPage;
    result: Awaited<ReturnType<typeof refreshAdminOrderProgress>>;
  }>();
  const currentRefresh = refresh?.base === base ? refresh.result : undefined;
  const { orders, hasNextPage, sandboxAvailable, liveRefunds, visitDiagnosticsUnavailable } =
    currentRefresh?.forbidden === false ? currentRefresh.page : base;

  useVisibleOrderRefresh(async () => {
    if (busy || error || currentRefresh?.forbidden) return;
    try {
      const result = await refreshProgress({ data: filter });
      setRefresh({ base, result });
    } catch {
      // Keep the last confirmed statuses during a temporary connection error.
    }
  });

  async function load(next: AdminOrderFilter) {
    setBusy(true);
    try {
      setResult({ filter: next, data: await listOrders({ data: next }) });
      setRefresh(undefined);
      setError(false);
    } catch {
      // Drop previously returned rows when the server can no longer authorize access.
      setResult(undefined);
      setError(true);
    } finally {
      setBusy(false);
    }
  }

  function searchOrders(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!busy) void load({ search, status, page: 1, sandbox });
  }

  return (
    <>
      {sandboxAvailable && (
        <div className="mb-4 flex gap-2" role="group" aria-label="Order environment">
          {([false, true] as const).map((showSandbox) => (
            <button
              key={String(showSandbox)}
              type="button"
              className="btn btn-ghost"
              aria-pressed={sandbox === showSandbox}
              disabled={busy || sandbox === showSandbox}
              onClick={() => {
                setSearch("");
                setStatus("all");
                void load({ ...defaultAdminOrderFilter, sandbox: showSandbox });
              }}
            >
              {showSandbox ? "Stripe Sandbox orders" : "Customer orders"}
            </button>
          ))}
        </div>
      )}
      {canExport && !sandbox && <AdminOrderExport />}
      {canExport && <AdminStripeFinancialExport key={String(sandbox)} sandbox={sandbox} />}
      <form className="mb-5 flex flex-wrap items-end gap-3" onSubmit={searchOrders}>
        <label className="grid flex-1 gap-1.5 text-sm sm:min-w-64">
          Order number or email
          <input
            type="search"
            value={search}
            maxLength={120}
            autoComplete="off"
            className="rounded-md border border-line bg-white px-3 py-2"
            onChange={(event) => setSearch(event.target.value)}
          />
        </label>
        <label className="grid gap-1.5 text-sm">
          Status
          <select
            value={status}
            className="rounded-md border border-line bg-white px-3 py-2"
            onChange={(event) => {
              const selected = ADMIN_ORDER_FILTERS.find(([value]) => value === event.target.value);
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
        <button type="submit" className="btn btn-primary min-w-32" disabled={busy}>
          {busy ? "Updating…" : "Search"}
        </button>
        <button
          type="button"
          className="btn btn-ghost"
          disabled={busy}
          onClick={() => void load(filter)}
        >
          Refresh
        </button>
      </form>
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
      {error || currentRefresh?.forbidden ? (
        <p role="alert">Could not load orders. Please try again.</p>
      ) : (
        <>
          {orders.length === 0 ? (
            <p role="status">No orders match these filters.</p>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-line bg-white">
              <table className="w-full min-w-[60rem] text-left text-sm">
                <caption className="sr-only">LegacyRX orders</caption>
                <thead className="bg-cream-warm text-burgundy-deep">
                  <tr>
                    {[
                      "Order",
                      "Date (ET)",
                      "Email",
                      "Product",
                      "Total",
                      "Order status",
                      "Payment",
                      "Clinical updates",
                      "Fulfillment",
                      ...(canManageNotes && !sandbox ? ["Notes"] : []),
                      ...(sandbox ? ["Sandbox refund"] : liveRefunds ? ["Live payment"] : []),
                    ].map((label) => (
                      <th key={label} scope="col" className="px-3 py-3">
                        {label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {orders.map((order) => (
                    <tr className="border-t border-line align-top" key={order.id}>
                      <th scope="row" className="whitespace-nowrap px-3 py-3">
                        #{order.order_number}
                      </th>
                      <td className="whitespace-nowrap px-3 py-3">
                        {orderDate.format(new Date(order.created_at))}
                      </td>
                      <td className="break-all px-3 py-3">{order.email}</td>
                      <td className="px-3 py-3">{order.product_name}</td>
                      <td className="px-3 py-3">{orderMoney.format(order.total)}</td>
                      <td className="px-3 py-3">{orderStatusLabel(order.status)}</td>
                      <td className="px-3 py-3">
                        <PaymentProgress order={order} fallback="—" />
                      </td>
                      <td className="px-3 py-3">
                        <ClinicalProgress order={order} staff />
                        {order.visitIssue && <VisitIssue issue={order.visitIssue} />}
                      </td>
                      <td className="px-3 py-3">
                        {order.fulfillment_status ? <FulfillmentProgress order={order} /> : "—"}
                      </td>
                      {canManageNotes && !sandbox && (
                        <td className="px-3 py-3">
                          <AdminOrderNotes orderId={order.id} orderNumber={order.order_number} />
                        </td>
                      )}
                      {(sandbox || liveRefunds) && (
                        <td className="px-3 py-3">
                          {order.environment === (sandbox ? "stripe_test" : "stripe_live") &&
                            (order.payment_status === "paid" ||
                              order.payment_status === "authorized" ||
                              order.payment_status === "refunded") && (
                              <AdminOrderRefund
                                key={order.payment_status}
                                orderId={order.id}
                                onRefund={() => load(filter)}
                              />
                            )}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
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
