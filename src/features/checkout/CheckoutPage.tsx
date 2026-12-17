import { Link, getRouteApi } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useRef, useState } from "react";
import { FunnelLoading, FunnelShell } from "@/components/layout/FunnelShell";
import { readFunnel } from "@/features/assessment/funnel-store";
import { MEDS, isMedKey, type MedKey, type Plan } from "@/features/catalog/legacyrx-data";
import { orderMoney } from "@/features/orders/order-progress";
import { getCheckoutQuote, startCheckout } from "./checkout.functions";
import { checkoutAssessmentRequired, checkoutStateUnavailable } from "./checkout-offer";

const route = getRouteApi("/checkout/$med");

export function CheckoutPending() {
  return (
    <FunnelShell pct={90} wide title="Pay for your order">
      <FunnelLoading label="Loading checkout" />
    </FunnelShell>
  );
}

export function CheckoutPage() {
  const { med } = route.useParams();
  const { offer: offerId } = route.useSearch();
  if (!isMedKey(med))
    return (
      <FunnelShell pct={90}>
        <p className="qsub">Unknown treatment.</p>
      </FunnelShell>
    );
  const funnel = readFunnel();
  const email = funnel.contact?.email;
  const plan: Plan["id"] = offerId
    ? "1"
    : MEDS[med].plans.some((p) => p.id === funnel.plan)
      ? funnel.plan
      : MEDS[med].plans[0]!.id;
  return (
    <PaymentForm
      key={[med, plan, email, offerId].join(":")}
      med={med}
      plan={plan}
      email={email}
      offerId={offerId}
    />
  );
}

function PaymentForm({
  med,
  plan,
  email,
  offerId,
}: {
  med: MedKey;
  plan: Plan["id"];
  email?: string;
  offerId?: string;
}) {
  const start = useServerFn(startCheckout);
  const getQuote = useServerFn(getCheckoutQuote);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [quote, setQuote] = useState<Awaited<ReturnType<typeof getCheckoutQuote>>>();
  const clicked = useRef(false);
  const planInfo = MEDS[med].plans.find((p) => p.id === plan);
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

  async function pay() {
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
          quotedAmount: quote.amountCents,
          quotedOffer: quote.offerKey,
        },
      });
      window.location.assign(url);
    } catch (e) {
      clicked.current = false;
      setBusy(false);
      setError(e instanceof Error ? e.message : "We could not start the payment.");
    }
  }

  return (
    <FunnelShell pct={90} wide title="Pay for your order">
      <p className="qsub mb-4 min-h-6" aria-live="polite">
        {quote
          ? `${quote.productName} · ${planInfo?.label ?? "Monthly"} · ${orderMoney.format(quote.amountCents / 100)}`
          : email && !error
            ? "Loading checkout amount…"
            : ""}
      </p>
      <p className="qsub">
        Already have an account?{" "}
        <a
          href={`/auth?next=${encodeURIComponent(`/checkout/${med}${offerId ? `?offer=${offerId}` : ""}`)}`}
        >
          Sign in
        </a>
      </p>
      {needsAssessment ? (
        <p className="qsub" role="alert">
          Complete the assessment first.{" "}
          <Link to="/qualify" search={{ med, offer: offerId }}>
            Start assessment
          </Link>
        </p>
      ) : (
        <button
          type="button"
          className="btn btn-primary"
          disabled={busy || !quote}
          onClick={() => void pay()}
        >
          {busy ? "Opening secure payment…" : "Continue to payment"}
        </button>
      )}
      {error && !needsAssessment && (
        <p className="qsub" role="alert" style={{ marginTop: 12 }}>
          {error}
        </p>
      )}
    </FunnelShell>
  );
}
