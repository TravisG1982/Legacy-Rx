import { getRouteApi, Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { getMyOrderReceipt, getMyOrders } from "./account.functions";
import { AccountOrdersPanel } from "./AccountOrdersPanel";
import { AccountConsultationBooking } from "@/features/checkout/ConsultationBooking";
import { useCheckoutRedirect } from "@/features/checkout/use-checkout-redirect";
import { ClinicalProgress, PaymentProgress } from "@/features/orders/OrderProgress";
import { FulfillmentProgress } from "@/features/orders/FulfillmentProgress";
import { orderMoney } from "@/features/orders/order-progress";
import { orderStatusMessage } from "@/features/orders/order-status";
import { useVisibleOrderRefresh } from "@/features/orders/use-visible-order-refresh";

const ordersRoute = getRouteApi("/_authenticated/account/");
const accountRoute = getRouteApi("/_authenticated/account");
type AccountOrdersData = Awaited<ReturnType<typeof getMyOrders>>["orders"] | null;

export function AccountPage() {
  const initial = ordersRoute.useLoaderData();
  const { verifiedUserId } = accountRoute.useLoaderData();
  return <AccountOrders key={verifiedUserId} initial={initial} userId={verifiedUserId} />;
}

function AccountOrders({ initial, userId }: { initial: AccountOrdersData; userId: string | null }) {
  const readOrders = useServerFn(getMyOrders);
  const [refresh, setRefresh] = useState<{ initial: typeof initial; orders: typeof initial }>();
  const orders = refresh && refresh.initial === initial ? refresh.orders : initial;

  useVisibleOrderRefresh(async () => {
    if (!userId) return;
    try {
      const result = await readOrders();
      setRefresh({ initial, orders: result.userId === userId ? result.orders : null });
    } catch {
      // Keep the last confirmed orders during a temporary connection error.
    }
  });

  return (
    <AccountOrdersPanel>
      {!orders && (
        <p className="m-0 text-sm text-destructive" role="alert">
          Could not load your orders. Please try again later.
        </p>
      )}
      {orders?.length === 0 && <p className="lx-muted">No orders yet.</p>}
      {orders?.map((o) => (
        <div key={o.order_number} className="account-order border-t border-line py-4">
          <div>
            <div className="font-semibold">{o.product_name}</div>
            <div className="lx-muted text-xs">
              #{o.order_number} · {accountOrderDate.format(new Date(o.created_at))}
            </div>
          </div>
          <div className="account-order-summary">
            <div>{orderMoney.format(o.total)}</div>
            <div className="lx-muted text-sm">
              <PaymentProgress order={o} fallback={orderStatusMessage(o.status)} />
              <ClinicalProgress order={o} />
              <FulfillmentProgress order={o} />
            </div>
            {o.bookingOrderId && <AccountConsultationBooking orderId={o.bookingOrderId} />}
            {o.checkoutOrderId && (
              <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 sm:justify-end">
                {o.receiptOrderId && (
                  <OrderReceiptButton orderId={o.receiptOrderId} orderNumber={o.order_number} />
                )}
                <Link
                  className="inline-flex min-h-10 items-center text-sm font-semibold underline underline-offset-4"
                  to="/checkout/result"
                  search={{ order: o.checkoutOrderId }}
                >
                  {o.payment_status === "pending"
                    ? "Resume checkout"
                    : o.intakeOrderId
                      ? "Continue intake"
                      : "View status"}
                </Link>
              </div>
            )}
          </div>
        </div>
      ))}
    </AccountOrdersPanel>
  );
}

const accountOrderDate = new Intl.DateTimeFormat(undefined, {
  month: "long",
  day: "numeric",
  year: "numeric",
});

function OrderReceiptButton({ orderId, orderNumber }: { orderId: string; orderNumber: string }) {
  const getReceipt = useServerFn(getMyOrderReceipt);
  const redirect = useCheckoutRedirect();
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState(false);

  async function openReceipt() {
    setOpening(true);
    setError(false);
    try {
      const { url } = await getReceipt({ data: { orderId } });
      redirect(url);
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
        className="relative min-h-10 text-sm underline underline-offset-4"
        disabled={opening}
        aria-busy={opening}
        aria-label={`View receipt for order #${orderNumber}`}
        onClick={() => void openReceipt()}
      >
        <span className={opening ? "invisible" : undefined}>View receipt</span>
        {opening && <span className="absolute inset-0 grid place-items-center">Opening…</span>}
      </button>
      {error && (
        <p role="alert" className="mt-1 text-sm">
          Could not open this receipt. Please try again.
        </p>
      )}
    </>
  );
}
