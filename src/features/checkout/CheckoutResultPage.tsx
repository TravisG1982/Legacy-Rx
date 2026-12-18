import { Link, getRouteApi } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState, type ReactNode } from "react";
import { FunnelLoading, FunnelShell } from "@/components/layout/FunnelShell";
import { useSessionUserId } from "@/features/auth/use-session-user-id";
import { useCheckoutRedirect } from "./use-checkout-redirect";
import { useCheckoutStatus } from "./use-checkout-status";
import { openCheckoutIntake, resumeCheckout } from "./checkout.functions";
import { ConsultationBooking } from "./ConsultationBooking";
import { PaymentReview } from "./PaymentReview";
import type { CheckoutReview } from "./refund-policy";
import type { CheckoutMed } from "@/features/catalog/checkout-med";
import { orderMoney } from "@/features/orders/order-progress";

const route = getRouteApi("/checkout/result");

export type CheckoutSearch = { o?: string; t?: string; order?: string; cancelled?: boolean };

const MESSAGES: Record<string, string> = {
  pending_payment: "Waiting for the payment result…",
  payment_failed: "The payment did not go through. You can try again.",
  authorized: "The payment was authorized (not yet captured).",
  released: "The card authorization was released. No payment was collected.",
  paid: "Payment received.",
  abandoned: "This payment was not completed.",
  refunded: "Your payment was refunded.",
  order_error: "We need to check this order. Please contact support.",
};

export function CheckoutResultRoute() {
  const search = route.useSearch();
  const userId = useSessionUserId();
  if (userId === undefined) return <CheckoutResultPending />;
  // Drop the previous viewer's order and pending reads on sign-out or account switch.
  const key = JSON.stringify([userId, search.order, search.o, search.t]);
  return <CheckoutResult key={key} {...search} guest={userId === null} />;
}

function PaymentStatusShell({ children }: { children: ReactNode }) {
  return (
    <FunnelShell pct={100} wide title="Payment status">
      <div className="checkout-status">{children}</div>
    </FunnelShell>
  );
}

export function CheckoutResultPending() {
  return (
    <PaymentStatusShell>
      <FunnelLoading label="Checking payment status" />
    </PaymentStatusShell>
  );
}

function CheckoutResult({ o, t, order, cancelled, guest }: CheckoutSearch & { guest: boolean }) {
  const { state, setState, refresh, pause, updateBooking, unavailable } = useCheckoutStatus({
    order,
    o,
    t,
  });
  const redirect = useCheckoutRedirect();
  const resume = useServerFn(resumeCheckout);
  const intake = useServerFn(openCheckoutIntake);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [recoveryMed, setRecoveryMed] = useState<CheckoutMed | null>(null);

  function setPending(value: boolean) {
    pause(value);
    setBusy(value);
  }

  async function act(action: "resume" | "intake", review?: CheckoutReview) {
    if (!order || busy) return;
    const data = { orderId: order };
    setPending(true);
    setActionError(null);
    let recheck = action === "resume";
    try {
      if (action === "resume") {
        const { url } = await resume({ data: { ...data, review } });
        redirect(url);
        return;
      }
      const visit = await intake({ data });
      if (visit.state === "sync" && !state?.bookingStatus) {
        // The hosted form has no redirect back. Check the second step before leaving.
        recheck = true;
      } else if (visit.state === "ready" || visit.state === "sync") {
        redirect(visit.url);
      } else if (visit.state === "cancellation_requested") {
        setState(
          (current) =>
            current && {
              ...current,
              cancellationRequested: true,
              canContinueIntake: false,
              bookingStatus: null,
            },
        );
      } else if (visit.state === "submitted") {
        setState(
          (current) => current && { ...current, intakeSubmitted: true, canContinueIntake: false },
        );
        recheck = true;
      } else if (visit.state === "assessment_required") {
        setRecoveryMed(visit.med);
      } else if (visit.state === "pending") {
        setActionError("We’re confirming your visit. Try opening the form again shortly.");
      } else {
        setState(
          (current) => current && { ...current, intakeNeedsReview: true, canContinueIntake: false },
        );
      }
    } catch (failure) {
      setActionError(failure instanceof Error ? failure.message : "Could not update the order.");
    } finally {
      pause(false);
      if (recheck) await refresh();
      setBusy(false);
    }
  }

  if (!state && !unavailable) return <CheckoutResultPending />;
  const refundedAmountCents = state?.refundedAmountCents ?? 0;
  return (
    <PaymentStatusShell>
      {!state ? (
        <p className="qsub" role="alert">
          This order is not available.{" "}
          {order && guest && (
            <a href={`/auth?next=${encodeURIComponent(`/checkout/result?order=${order}`)}`}>
              Sign in
            </a>
          )}
        </p>
      ) : (
        <>
          <p className="qsub wrap-anywhere">Order {state.orderNumber}</p>
          <p className="qsub" role="status">
            {cancelled && state.status === "pending_payment"
              ? "You left Stripe Checkout."
              : (MESSAGES[state.status] ?? "Status unavailable.")}
          </p>
          {actionError && !state.intakeSubmitted && !state.cancellationRequested && (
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
          {order && state.intakeNeedsReview && (
            <p className="qsub" role="status">
              We couldn’t open your medical form. Please contact support with your order number.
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
          {order &&
            state.status === "pending_payment" &&
            (state.reviewAmountCents != null ? (
              <>
                <p className="qsub">
                  Order total · {orderMoney.format(state.reviewAmountCents / 100)}
                </p>
                <PaymentReview
                  key={state.reviewAmountCents}
                  amountCents={state.reviewAmountCents}
                  busy={busy}
                  label="Resume checkout"
                  onConfirm={(review) => void act("resume", review)}
                />
              </>
            ) : (
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy}
                onClick={() => void act("resume")}
              >
                Resume checkout
              </button>
            ))}
          {order && (state.canContinueIntake || state.intakeSubmitted || state.bookingStatus) && (
            <div className="checkout-steps">
              {state.bookingStatus === "available" && (
                <p className="checkout-guidance" role="status">
                  {state.intakeSubmitted
                    ? "Choose a time for your consultation."
                    : "Complete both steps. You can return here to finish either one."}
                </p>
              )}
              {state.intakeSubmitted && (
                <p className="checkout-submitted" role="status">
                  Medical form submitted.
                </p>
              )}
              {state.canContinueIntake &&
                (recoveryMed ? (
                  <Link
                    to="/qualify"
                    search={{ med: recoveryMed, order }}
                    className="btn btn-primary"
                  >
                    Confirm assessment details
                  </Link>
                ) : (
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={busy}
                    onClick={() => void act("intake")}
                  >
                    {state.bookingStatus ? "Open medical form" : "Continue to medical form"}
                  </button>
                ))}
              {state.bookingStatus && (
                <ConsultationBooking
                  orderId={order}
                  disabled={busy}
                  bookingStatus={state.bookingStatus}
                  onStatus={updateBooking}
                  onPendingChange={setPending}
                />
              )}
            </div>
          )}
        </>
      )}
    </PaymentStatusShell>
  );
}
