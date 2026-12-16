import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { getMyAccount, getMyOrderReceipt } from "@/lib/account.functions";
import { OrderHelp } from "@/components/OrderHelp";
import { ClinicalProgress, PaymentProgress } from "@/components/OrderProgress";
import { orderMoney } from "@/lib/order-progress";
import { orderStatusMessage } from "@/lib/order-status";

export const Route = createFileRoute("/_authenticated/account")({
  head: () => ({
    meta: [
      { title: "My account - LegacyRX" },
      { name: "description", content: "Your LegacyRX orders and their status." },
      { property: "og:title", content: "My account - LegacyRX" },
      { property: "og:description", content: "Your LegacyRX orders and their status." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: AccountPage,
});

type Account = Awaited<ReturnType<typeof getMyAccount>>;

function AccountPage() {
  const navigate = useNavigate();
  const load = useServerFn(getMyAccount);
  const [data, setData] = useState<Account | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    load().then(setData, () => setErr("Could not load your account. Please try again later."));
  }, [load]);

  async function signOut() {
    const { error } = await supabase.auth.signOut();
    if (error) {
      setErr("Could not sign out. Please try again.");
      return;
    }
    void navigate({ to: "/" });
  }

  const fmt = (d?: string | null) =>
    d
      ? new Date(d).toLocaleDateString(undefined, {
          month: "long",
          day: "numeric",
          year: "numeric",
        })
      : "—";

  return (
    <div style={{ maxWidth: 760, margin: "40px auto", padding: "0 16px" }}>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: 12,
          flexWrap: "wrap",
        }}
      >
        <div>
          <h1 style={{ fontSize: "1.6rem", margin: 0 }}>My account</h1>
          <p className="lx-muted" style={{ margin: "4px 0 0" }}>
            {data?.email}
          </p>
        </div>
        <button className="btn btn-ghost" onClick={() => void signOut()}>
          Sign out
        </button>
      </div>
      {err && <p style={{ marginTop: 16 }}>{err}</p>}

      <div className="co-box" style={{ marginTop: 20, padding: 20 }}>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg">Orders</h2>
          <Link className="text-sm underline" to="/contact-us" search={{ subject: "order" }}>
            Contact support
          </Link>
        </div>
        {data && data.orders.length === 0 && <p className="lx-muted">No orders yet.</p>}
        {data?.orders.map((o) => (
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
      </div>
      {data && <OrderHelp orderNumbers={data.orders.map((order) => order.order_number)} />}
    </div>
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
