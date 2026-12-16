import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState, type FormEvent } from "react";
import { AdminOrderExport } from "@/components/AdminOrderExport";
import { AdminOrderNotes } from "@/components/AdminOrderNotes";
import { AdminOrderSummary } from "@/components/AdminOrderSummary";
import { AdminSandboxRefund } from "@/components/AdminSandboxRefund";
import { ClinicalProgress, PaymentProgress } from "@/components/OrderProgress";
import { listAdminOrders, type AdminOrderFilter } from "@/lib/admin-orders.functions";
import { getAdminOrderSummary, recentSummaryPeriod } from "@/lib/admin-order-summary.functions";
import { ADMIN_ORDER_FILTERS, orderMoney, orderStatusLabel } from "@/lib/order-progress";

const firstPage: AdminOrderFilter = { search: "", status: "all", page: 1 };
const orderDate = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeZone: "America/New_York",
});

export const Route = createFileRoute("/admin/orders")({
  loader: async ({ context: { admin } }) => {
    if (admin.state !== "ready" || !admin.permissions?.view_orders) return null;
    const period = recentSummaryPeriod(1);
    const [orders, summary] = await Promise.all([
      listAdminOrders({ data: firstPage }),
      getAdminOrderSummary({ data: period }).catch(() => null),
    ]);
    return { orders, period, summary };
  },
  component: OrdersPage,
  errorComponent: () => <p role="alert">Could not load orders. Please reload the page.</p>,
});

type OrderPage = Awaited<ReturnType<typeof listAdminOrders>>;

function OrdersPage() {
  const initial = Route.useLoaderData();
  const { admin } = Route.useRouteContext();
  if (!initial) return <p>Order access is not assigned to this account.</p>;
  return (
    <>
      <h1 className="mb-5 text-2xl font-semibold">Orders</h1>
      <AdminOrderSummary initial={initial.summary} initialPeriod={initial.period} />
      <OrdersTable
        initial={initial.orders}
        canExport={!!admin.permissions?.export_orders}
        canManageNotes={!!admin.permissions?.manage_order_notes}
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
  const [result, setResult] = useState<{ filter: AdminOrderFilter; data: OrderPage }>();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState(firstPage.status);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const filter = result?.filter ?? firstPage;
  const { orders, hasNextPage, sandboxAvailable } = result?.data ?? initial;
  const sandbox = filter.sandbox === true;

  async function load(next: AdminOrderFilter) {
    setBusy(true);
    try {
      setResult({ filter: next, data: await listOrders({ data: next }) });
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
                void load({ ...firstPage, sandbox: showSandbox });
              }}
            >
              {showSandbox ? "Stripe Sandbox orders" : "Customer orders"}
            </button>
          ))}
        </div>
      )}
      {canExport && !sandbox && <AdminOrderExport />}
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
        <button type="submit" className="btn btn-primary" disabled={busy}>
          Search
        </button>
      </form>
      {filter.status === "paid_intake_unconfirmed" && (
        <p className="lx-muted mb-3 text-sm">
          No intake submission, completed consultation or prescription is recorded for these orders.
        </p>
      )}
      {busy && (
        <p role="status" className="mb-3 text-sm">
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
                      ...(canManageNotes && !sandbox ? ["Notes"] : []),
                      ...(sandbox ? ["Sandbox refund"] : []),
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
                      </td>
                      {canManageNotes && !sandbox && (
                        <td className="px-3 py-3">
                          <AdminOrderNotes orderId={order.id} orderNumber={order.order_number} />
                        </td>
                      )}
                      {sandbox && (
                        <td className="px-3 py-3">
                          {(order.payment_status === "paid" ||
                            order.payment_status === "refunded") && (
                            <AdminSandboxRefund orderId={order.id} onRefund={() => load(filter)} />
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
