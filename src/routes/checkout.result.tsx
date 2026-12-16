import { Link, createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import { FunnelLoading, FunnelShell } from "../components/FunnelShell";
import { getStripeTestOrderStatus } from "../lib/stripe-test-checkout.functions";
import {
  openCheckoutIntake,
  readCheckout,
  requestSandboxRefund,
  resumeCheckout,
} from "../lib/checkout.functions";
import type { MedKey } from "../lib/legacyrx-data";
import { orderMoney } from "../lib/order-progress";

type CheckoutSearch = { o?: string; t?: string; order?: string; cancelled?: boolean };

const paymentStatusTitle = "Payment status";

export const Route = createFileRoute("/checkout/result")({
  validateSearch: (s: Record<string, unknown>): CheckoutSearch => ({
    o: typeof s.o === "string" ? s.o : undefined,
    t: typeof s.t === "string" ? s.t : undefined,
    order: typeof s.order === "string" ? s.order : undefined,
    cancelled:
      s.cancelled === true || s.cancelled === 1 || s.cancelled === "1" || s.cancelled === "true"
        ? true
        : undefined,
  }),
  ssr: false,
  staticData: { layout: "funnel" },
  head: () => ({
    meta: [
      { title: "Payment status - LegacyRX" },
      { name: "robots", content: "noindex, nofollow" },
      // Legacy receipt URLs can contain an access token.
      { name: "referrer", content: "no-referrer" },
    ],
  }),
  component: CheckoutResultRoute,
  pendingComponent: CheckoutResultPending,
});

const MESSAGES: Record<string, string> = {
  pending_payment: "Waiting for the payment result…",
  payment_failed: "The payment did not go through. You can try again.",
  authorized: "The payment was authorized (not yet captured).",
  paid: "Payment received.",
  abandoned: "This payment was not completed.",
  refunded: "Your payment was refunded.",
  order_error: "We need to check this order. Please contact support.",
};

function CheckoutResultRoute() {
  const search = Route.useSearch();
  return <CheckoutResult key={search.order ?? [search.o, search.t].join(":")} {...search} />;
}

function PaymentStatusLoading() {
  return <FunnelLoading label="Checking payment status" />;
}

function CheckoutResultPending() {
  return (
    <FunnelShell pct={100} wide title={paymentStatusTitle}>
      <PaymentStatusLoading />
    </FunnelShell>
  );
}

function CheckoutResult({ o, t, order, cancelled }: CheckoutSearch) {
  const load = useServerFn(getStripeTestOrderStatus);
  const loadOrder = useServerFn(readCheckout);
  const resume = useServerFn(resumeCheckout);
  const refund = useServerFn(requestSandboxRefund);
  const intake = useServerFn(openCheckoutIntake);
  const [state, setState] = useState<{
    status: string;
    orderNumber: string;
    refundStatus?: string | null;
    refundedAmountCents?: number;
    refundFailed?: boolean;
    cancellationRequested?: boolean;
    canContinueIntake?: boolean;
    sandboxFullRefundAvailable?: boolean;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [recoveryMed, setRecoveryMed] = useState<MedKey | null>(null);

  useEffect(() => {
    const query = order
      ? () => loadOrder({ data: { orderId: order } })
      : o && t
        ? () => load({ data: { orderId: o, token: t } })
        : null;
    if (!query) {
      setError("This order is not available.");
      return;
    }
    let active = true;
    let tries = 0;
    let timeout: ReturnType<typeof setTimeout>;
    const tick = async () => {
      try {
        const r = await query();
        if (!active) return;
        setError(null);
        setState(r);
        // The webhook can lag the redirect, so keep checking briefly while still pending.
        const pendingRefund = "refundStatus" in r && r.refundStatus === "pending";
        if ((r.status === "pending_payment" || pendingRefund) && ++tries < 15) {
          timeout = setTimeout(() => void tick(), 2000);
        }
      } catch {
        if (active) setError("This order is not available.");
      }
    };
    void tick();
    return () => {
      active = false;
      clearTimeout(timeout);
    };
  }, [o, t, order, load, loadOrder, refresh]);

  async function act(action: "resume" | "refund" | "intake") {
    if (!order || busy) return;
    const data = { orderId: order };
    setBusy(true);
    setActionError(null);
    try {
      if (action === "resume") {
        const { url } = await resume({ data });
        window.location.assign(url);
        return;
      }
      if (action === "intake") {
        const visit = await intake({ data });
        if (visit.state === "ready") {
          window.location.assign(visit.url);
        } else if (visit.state === "cancellation_requested") {
          setState(
            (current) =>
              current && { ...current, cancellationRequested: true, canContinueIntake: false },
          );
        } else if (visit.state === "assessment_required") {
          setRecoveryMed(visit.med);
        } else if (visit.state === "pending") {
          setActionError("We’re confirming your visit. Try opening the form again shortly.");
        } else {
          setActionError(
            "We need to check your visit before opening the form. Please contact support with your order number.",
          );
        }
        return;
      }
      await refund({ data });
    } catch (failure) {
      setActionError(failure instanceof Error ? failure.message : "Could not update the order.");
    } finally {
      setBusy(false);
      if (action !== "intake") setRefresh((n) => n + 1);
    }
  }

  const refundedAmountCents = state?.refundedAmountCents ?? 0;
  return (
    <FunnelShell pct={100} wide title={paymentStatusTitle}>
      {error ? (
        <p className="qsub" role="alert">
          {error}{" "}
          {order && (
            <a href={`/auth?next=${encodeURIComponent(`/checkout/result?order=${order}`)}`}>
              Sign in
            </a>
          )}
        </p>
      ) : state ? (
        <>
          <p className="qsub">Order {state.orderNumber}</p>
          <p className="qsub" role="status">
            {cancelled && state.status === "pending_payment"
              ? "You left Stripe Checkout."
              : (MESSAGES[state.status] ?? "Status unavailable.")}
          </p>
          {actionError && (
            <p className="qsub" role="alert">
              {actionError}
            </p>
          )}
          {order && state.refundStatus === "pending" && (
            <p className="qsub">Awaiting refund confirmation.</p>
          )}
          {order && state.refundFailed && (
            <p className="qsub" role="alert">
              Stripe reported that a refund attempt failed.
            </p>
          )}
          {order && state.status === "paid" && refundedAmountCents > 0 && (
            <p className="qsub">
              Partially refunded · {orderMoney.format(refundedAmountCents / 100)}
            </p>
          )}
          {order && state.cancellationRequested && (
            <p className="qsub" role="status">
              We received a cancellation request for your visit.
            </p>
          )}
          {order && state.status === "pending_payment" && (
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy}
              onClick={() => void act("resume")}
            >
              Resume checkout
            </button>
          )}
          {order &&
            state.canContinueIntake &&
            (recoveryMed ? (
              <Link to="/qualify" search={{ med: recoveryMed, order }} className="btn btn-primary">
                Confirm assessment details
              </Link>
            ) : (
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy}
                onClick={() => void act("intake")}
              >
                Continue to medical form
              </button>
            ))}
          {order && state.sandboxFullRefundAvailable && (
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy}
              onClick={() => void act("refund")}
            >
              {state.refundStatus === "pending"
                ? "Check or retry test refund"
                : "Refund full test payment"}
            </button>
          )}
        </>
      ) : (
        <PaymentStatusLoading />
      )}
    </FunnelShell>
  );
}
