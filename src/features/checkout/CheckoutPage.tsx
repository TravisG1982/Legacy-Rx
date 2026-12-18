import { Link, getRouteApi } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useRef, useState } from "react";
import { FunnelShell } from "@/components/layout/FunnelShell";
import { LoadingState } from "@/components/PageLoading";
import { Skeleton } from "@/components/ui/skeleton";
import { readFunnel } from "@/features/assessment/funnel-store";
import { useSessionUserId } from "@/features/auth/use-session-user-id";
import type { Plan } from "@/features/catalog/legacyrx-data";
import { checkoutSelection, type CheckoutMed } from "@/features/catalog/checkout-med";
import { orderMoney } from "@/features/orders/order-progress";
import { getCheckoutQuote, startCheckout } from "./checkout.functions";
import { checkoutAssessmentRequired, checkoutStateUnavailable } from "./checkout-offer";
import { useCheckoutRedirect } from "./use-checkout-redirect";
import { PaymentReview } from "./PaymentReview";
import type { CheckoutReview } from "./refund-policy";

const route = getRouteApi("/checkout/$med");

export function CheckoutPending() {
  return (
    <FunnelShell pct={90} wide title="Pay for your order">
      <LoadingState label="Loading checkout" className="space-y-5 pt-2">
        <Skeleton className="h-5 w-2/3 max-w-96" />
        <Skeleton className="h-5 w-4/5" />
        <Skeleton className="h-[38rem] rounded-xl md:h-[24rem]" />
        <Skeleton className="h-5 w-1/2" />
        <Skeleton className="h-14 w-full max-w-72 rounded-full" />
      </LoadingState>
    </FunnelShell>
  );
}

export function CheckoutPage() {
  const { med } = route.useParams();
  const { offer: offerId } = route.useSearch();
  const userId = useSessionUserId();
  if (userId === undefined) return <CheckoutPending />;
  const funnel = readFunnel();
  const selection = checkoutSelection(med, offerId, funnel.plan);
  if (!selection)
    return (
      <FunnelShell pct={90}>
        <p className="qsub">Unknown treatment.</p>
      </FunnelShell>
    );
  const email = funnel.contact?.email;
  return (
    <PaymentForm
      key={[userId, med, selection.plan, email, offerId].join(":")}
      {...selection}
      guest={userId === null}
      email={email}
      offerId={offerId}
    />
  );
}

function PaymentForm({
  guest,
  med,
  plan,
  label,
  email,
  offerId,
}: {
  guest: boolean;
  med: CheckoutMed;
  plan: Plan["id"];
  label: string;
  email?: string;
  offerId?: string;
}) {
  const start = useServerFn(startCheckout);
  const redirect = useCheckoutRedirect();
  const getQuote = useServerFn(getCheckoutQuote);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [quote, setQuote] = useState<Awaited<ReturnType<typeof getCheckoutQuote>>>();
  const clicked = useRef(false);
  const needsAssessment = !email || error === checkoutAssessmentRequired;

  useEffect(() => {
    if (!email) return;
    let active = true;
    void getQuote({ data: { med, plan, email, offerId } })
      .then((value) => {
        if (active) setQuote(value);
      })
      .catch((error: unknown) => {
        if (!active) return;
        setError(
          error instanceof Error &&
            [checkoutStateUnavailable, checkoutAssessmentRequired].includes(error.message)
            ? error.message
            : "Could not load the checkout amount. Refresh the page to try again.",
        );
      });
    return () => {
      active = false;
    };
  }, [email, getQuote, med, plan, offerId]);

  async function pay(review: CheckoutReview) {
    // A second click while the first is in flight must not start a second payment.
    if (clicked.current || !email || !quote) return;
    clicked.current = true;
    setBusy(true);
    setError(null);
    try {
      const { url } = await start({
        data: {
          med,
          plan,
          email,
          offerId,
          review,
          quotedOffer: quote.offerKey,
        },
      });
      redirect(url);
    } catch (e) {
      clicked.current = false;
      setBusy(false);
      setError(e instanceof Error ? e.message : "We could not start the payment.");
    }
  }

  return (
    <FunnelShell pct={90} wide title="Pay for your order">
      <p className="qsub mb-4 min-h-[3.2em] sm:min-h-[1.6em]" aria-live="polite">
        {quote
          ? `${quote.productName} · ${label} · ${orderMoney.format(quote.amountCents / 100)}`
          : email && !error
            ? "Loading checkout amount…"
            : ""}
      </p>
      {guest && (
        <p className="mb-4 text-sm">
          Already have an account?{" "}
          <a
            className="underline"
            href={`/auth?next=${encodeURIComponent(`/checkout/${med}${offerId ? `?offer=${offerId}` : ""}`)}`}
          >
            Sign in
          </a>
        </p>
      )}
      {needsAssessment && (
        <p className="qsub" role="alert">
          Complete the assessment first.{" "}
          <Link to="/qualify" search={{ med, offer: offerId }}>
            Start assessment
          </Link>
        </p>
      )}
      {!needsAssessment && (quote || !error) && (
        <PaymentReview
          key={`${quote?.offerKey}:${quote?.amountCents}`}
          amountCents={quote?.amountCents}
          busy={busy}
          onConfirm={pay}
        />
      )}
      {error && !needsAssessment && (
        <p className="qsub" role="alert" style={{ marginTop: 12 }}>
          {error}
        </p>
      )}
    </FunnelShell>
  );
}
