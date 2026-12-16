import { Link, createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useRef, useState } from "react";
import { FunnelLoading, FunnelShell } from "../components/FunnelShell";
import { readFunnel } from "../lib/funnel-store";
import { MEDS, isMedKey, type Plan } from "../lib/legacyrx-data";
import { startCheckout } from "../lib/checkout.functions";

export const Route = createFileRoute("/checkout/$med")({
  ssr: false,
  staticData: { layout: "funnel" },
  head: () => ({
    meta: [{ title: "Checkout - LegacyRX" }, { name: "robots", content: "noindex, nofollow" }],
  }),
  component: CheckoutPage,
  pendingComponent: CheckoutPending,
});

function CheckoutPending() {
  return (
    <FunnelShell pct={90} wide title="Pay for your order">
      <FunnelLoading label="Loading checkout" />
    </FunnelShell>
  );
}

function CheckoutPage() {
  const { med } = Route.useParams();
  const start = useServerFn(startCheckout);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const clicked = useRef(false);

  if (!isMedKey(med))
    return (
      <FunnelShell pct={90}>
        <p className="qsub">Unknown treatment.</p>
      </FunnelShell>
    );
  const funnel = readFunnel();
  const email = funnel.contact?.email;
  const plan: Plan["id"] = MEDS[med].plans.some((p) => p.id === funnel.plan)
    ? funnel.plan
    : MEDS[med].plans[0]!.id;
  const planInfo = MEDS[med].plans.find((p) => p.id === plan)!;

  async function pay() {
    // A second click while the first is in flight must not start a second payment.
    if (clicked.current || !email || !isMedKey(med)) return;
    clicked.current = true;
    setBusy(true);
    setError(null);
    try {
      const { url } = await start({ data: { med, plan, email } });
      window.location.assign(url);
    } catch (e) {
      clicked.current = false;
      setBusy(false);
      setError(e instanceof Error ? e.message : "We could not start the payment.");
    }
  }

  return (
    <FunnelShell pct={90} wide title="Pay for your order">
      <p className="qsub" style={{ marginBottom: 16 }}>
        {MEDS[med].name} · {planInfo.label} · ${planInfo.total}
      </p>
      <p className="qsub">
        Already have an account?{" "}
        <a href={`/auth?next=${encodeURIComponent(`/checkout/${med}`)}`}>Sign in</a>
      </p>
      {!email ? (
        <p className="qsub" role="alert">
          Complete the assessment first. <Link to="/qualify">Start assessment</Link>
        </p>
      ) : (
        <button
          type="button"
          className="btn btn-primary"
          disabled={busy}
          onClick={() => void pay()}
        >
          {busy ? "Opening secure payment…" : "Continue to payment"}
        </button>
      )}
      {error && (
        <p className="qsub" role="alert" style={{ marginTop: 12 }}>
          {error}
        </p>
      )}
    </FunnelShell>
  );
}
