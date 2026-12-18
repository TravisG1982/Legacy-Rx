import { Link, getRouteApi } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState, type ReactNode } from "react";
import { LoadingState } from "@/components/PageLoading";
import { Skeleton } from "@/components/ui/skeleton";
import { CheckoutProgress } from "./CheckoutProgress";
import { FunnelShell } from "@/components/layout/FunnelShell";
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
    <FunnelShell hideTrust>
      <div className="checkout-status">{children}</div>
    </FunnelShell>
  );
}

export function CheckoutResultPending() {
  return (
    <PaymentStatusShell>
      <LoadingState label="Checking order status" className="grid min-w-0 gap-5">
        <div>
          <Skeleton className="h-8 w-40" />
          <Skeleton className="mt-1 h-5 w-32" />
        </div>
        <ol className="checkout-track">
          {[0, 1, 2].map((step) => (
            <li key={step}>
              <span />
              <Skeleton className="mx-auto h-4 w-20 max-w-full max-[32rem]:mx-0" />
            </li>
          ))}
        </ol>
        <div className="space-y-2">
          <Skeleton className="h-8 w-2/3" />
          <Skeleton className="h-5 w-full" />
          <Skeleton className="h-5 w-1/2" />
        </div>
        <Skeleton className="h-11 w-52 max-w-full rounded-full" />
        <div className="space-y-3 border-t border-line pt-4">
          <Skeleton className="h-4 w-4/5" />
          <Skeleton className="h-5 w-48 max-w-full" />
        </div>
      </LoadingState>
    </PaymentStatusShell>
  );
}

function CheckoutResult({ o, t, order, cancelled, guest }: CheckoutSearch & { guest: boolean }) {
  const { state, setState, refresh, pause, updateBooking, unavailable, stale } = useCheckoutStatus({
    order,
    o,
    t,
  });
  const redirect = useCheckoutRedirect();
  const resume = useServerFn(resumeCheckout);
  const intake = useServerFn(openCheckoutIntake);
  const [retrying, setRetrying] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<"resume" | "intake" | "booking" | null>(null);
  const busy = pendingAction !== null;
  const [recoveryMed, setRecoveryMed] = useState<CheckoutMed | null>(null);

  function setPending(action: typeof pendingAction) {
    pause(action !== null);
    setPendingAction(action);
  }

  async function act(action: "resume" | "intake", review?: CheckoutReview) {
    if (!order || busy) return;
    const data = { orderId: order };
    setPending(action);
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
          (current) =>
            current && {
              ...current,
              intakeNeedsReview: true,
              canContinueIntake: false,
              bookingStatus: null,
            },
        );
      }
    } catch (failure) {
      setActionError(failure instanceof Error ? failure.message : "Could not update the order.");
    } finally {
      pause(false);
      if (recheck) await refresh();
      setPendingAction(null);
    }
  }

  if (!state && !unavailable) return <CheckoutResultPending />;

  if (!state)
    return (
      <PaymentStatusShell>
        <h1 className="text-2xl">Order unavailable</h1>
        <p className="qsub" role="alert">
          We couldn’t confirm access to this order. Try again or sign in with the email used at
          checkout.
        </p>
        <button
          className="btn btn-ghost min-w-32"
          type="button"
          disabled={retrying}
          onClick={async () => {
            setRetrying(true);
            try {
              await refresh();
            } finally {
              setRetrying(false);
            }
          }}
        >
          {retrying ? "Checking…" : "Try again"}
        </button>
        {order && guest && (
          <a
            className="ml-3 underline"
            href={`/auth?next=${encodeURIComponent(`/checkout/result?order=${order}`)}`}
          >
            Sign in
          </a>
        )}
      </PaymentStatusShell>
    );

  const refundedAmountCents = state.refundedAmountCents ?? 0;
  const booking =
    state.intakeSubmitted && state.bookingStatus === "scheduled" ? null : state.bookingStatus;

  // Older Stripe test receipts contain payment data only.
  if (!order)
    return (
      <PaymentStatusShell>
        <h1 className="text-2xl">Payment status</h1>
        <p className="qsub wrap-anywhere">Order {state.orderNumber}</p>
        <p role="status">{MESSAGES[state.status] ?? "Status unavailable."}</p>
      </PaymentStatusShell>
    );

  return (
    <PaymentStatusShell>
      <div className="grid min-w-0 gap-5">
        <header>
          <h1 className="m-0 text-2xl">Order status</h1>
          <p className="m-0 mt-1 text-sm wrap-anywhere text-muted-foreground">
            Order #{state.orderNumber}
          </p>
        </header>
        <CheckoutProgress order={state} leftCheckout={cancelled} stale={stale} />
        {actionError && (state.status === "pending_payment" || state.canContinueIntake) && (
          <p className="m-0 text-sm" role="alert">
            {actionError}
          </p>
        )}
        {state.refundFailed && state.status !== "refunded" && (
          <p className="m-0 text-sm" role="alert">
            A refund attempt failed. Please contact support with your order number.
          </p>
        )}
        {refundedAmountCents > 0 && (
          <p className="m-0 text-sm font-semibold">
            {state.status === "refunded" ? "Refunded" : "Partially refunded"} ·{" "}
            {orderMoney.format(refundedAmountCents / 100)}
          </p>
        )}
        {state.status === "pending_payment" &&
          (state.reviewAmountCents != null ? (
            <>
              <p className="m-0 font-semibold text-ink">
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
              {busy ? "Opening payment…" : "Resume checkout"}
            </button>
          ))}

        {(state.canContinueIntake || booking) && (
          <div className="checkout-steps">
            {state.canContinueIntake &&
              (recoveryMed ? (
                <Link
                  to="/qualify"
                  search={{ med: recoveryMed, order }}
                  className="btn btn-primary"
                >
                  Confirm details
                </Link>
              ) : (
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={busy}
                  onClick={() => void act("intake")}
                >
                  {pendingAction === "intake" ? "Checking…" : "Open medical form"}
                </button>
              ))}
            {booking && (
              <ConsultationBooking
                orderId={order}
                disabled={busy}
                bookingStatus={booking}
                onStatus={updateBooking}
                onPendingChange={(checking) => setPending(checking ? "booking" : null)}
              />
            )}
          </div>
        )}
        <footer className="mt-1 space-y-2 border-t border-line pt-4 text-sm text-muted-foreground">
          {state.mode === "test" ? (
            <p className="m-0">
              Sandbox order. Bookmark this page to return with the same test account.
            </p>
          ) : (
            <>
              <p className="m-0">
                {guest
                  ? "Sign in or create an account with the email you used at checkout. Once verified, open My account → Orders to return here."
                  : "You can return to this page from My account → Orders."}
              </p>
              <Link
                to="/account"
                className="inline-flex min-h-10 items-center font-semibold underline underline-offset-4"
              >
                {guest ? "Sign in to view orders" : "My orders"}
              </Link>
            </>
          )}
          <Link
            to="/contact-us"
            search={{ subject: "order" }}
            className="inline-flex min-h-10 items-center underline underline-offset-4"
          >
            Contact support
          </Link>
        </footer>
      </div>
    </PaymentStatusShell>
  );
}
