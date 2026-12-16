import { getRouteApi, Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { getMyOrderReceipt } from "./account.functions";
import { AccountOrdersPanel } from "./AccountOrdersPanel";
import { ClinicalProgress, PaymentProgress } from "@/features/orders/OrderProgress";
import { orderMoney } from "@/features/orders/order-progress";
import { orderStatusMessage } from "@/features/orders/order-status";

const ordersRoute = getRouteApi("/_authenticated/account/");

export function AccountPage() {
  const orders = ordersRoute.useLoaderData();

  const fmt = (d?: string | null) =>
    d
      ? new Date(d).toLocaleDateString(undefined, {
          month: "long",
          day: "numeric",
          year: "numeric",
        })
      : "—";

  return (
    <AccountOrdersPanel>
      {!orders && (
        <p className="m-0 text-sm text-destructive" role="alert">
          Could not load your orders. Please try again later.
        </p>
      )}
      {orders?.length === 0 && <p className="lx-muted">No orders yet.</p>}
      {orders?.map((o) => (
        <div
          key={o.order_number}
          className="account-order"
          style={{
            padding: "10px 0",
            borderTop: "1px solid var(--border, #eee)",
          }}
        >
          <div>
            <div style={{ fontWeight: 600 }}>{o.product_name}</div>
            <div className="lx-muted" style={{ fontSize: ".8rem" }}>
              #{o.order_number} · {fmt(o.created_at)}
            </div>
          </div>
          <div className="account-order-summary">
            <div>{orderMoney.format(o.total)}</div>
            <div className="lx-muted" style={{ fontSize: ".85rem" }}>
              <PaymentProgress order={o} fallback={orderStatusMessage(o.status)} />
              <ClinicalProgress order={o} />
            </div>
            {o.receiptOrderId && (
              <OrderReceiptButton orderId={o.receiptOrderId} orderNumber={o.order_number} />
            )}
            {o.intakeOrderId && (
              <Link
                className="mt-2 block text-sm underline"
                to="/checkout/result"
                search={{ order: o.intakeOrderId }}
              >
                Complete Intake
              </Link>
            )}
          </div>
        </div>
      ))}
    </AccountOrdersPanel>
  );
}

function OrderReceiptButton({ orderId, orderNumber }: { orderId: string; orderNumber: string }) {
  const getReceipt = useServerFn(getMyOrderReceipt);
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState(false);

  async function openReceipt() {
    setOpening(true);
    setError(false);
    try {
      const { url } = await getReceipt({ data: { orderId } });
      window.location.assign(url);
    } catch {
      setError(true);
    } finally {
      setOpening(false);
    }
  }

  return (
    <>
      <button
        type="button"
        className="mt-2 text-sm underline"
        disabled={opening}
        aria-label={`View receipt for order #${orderNumber}`}
        onClick={() => void openReceipt()}
      >
        {opening ? "Opening receipt…" : "View receipt"}
      </button>
      {error && (
        <p role="alert" className="mt-1 text-sm">
          Could not open this receipt. Please try again.
        </p>
      )}
    </>
  );
}
