import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useRef, useState } from "react";
import { FunnelLoading, FunnelShell } from "@/components/layout/FunnelShell";
import { supabase } from "@/integrations/supabase/client";
import { getCheckoutAccessMode, getCheckoutMode } from "@/features/checkout/checkout.functions";
import { checkoutOfferSearch } from "@/features/checkout/checkout-offer";
import { createFuseCheckout } from "@/integrations/fusehealth/fuse-checkout.functions";
import { readFunnel } from "@/features/assessment/funnel-store";
import { leadSessionId } from "@/features/leads/lead-capture";
import { MEDS, hasFuseProgram, isMedKey } from "@/features/catalog/legacyrx-data";
import {
  checkoutSelection,
  isCheckoutMed,
  type CheckoutMed,
} from "@/features/catalog/checkout-med";

export const Route = createFileRoute("/start/$med")({
  validateSearch: (search) => checkoutOfferSearch.parse(search),
  staticData: { layout: "funnel" },
  head: () => ({
    meta: [
      { title: "Start Your Visit - LegacyRX" },
      {
        name: "description",
        content:
          "Complete your secure health questionnaire and payment with LegacyRX's licensed partner.",
      },
      { property: "og:title", content: "Start Your Visit - LegacyRX" },
      {
        property: "og:description",
        content: "Secure health questionnaire and payment for your LegacyRX treatment.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: StartVisitPage,
});

function StartVisitPage() {
  const { med } = Route.useParams();
  const { offer: offerId } = Route.useSearch();
  const navigate = useNavigate();
  const start = useServerFn(createFuseCheckout);
  const checkoutMode = useServerFn(getCheckoutMode);
  const checkoutAccess = useServerFn(getCheckoutAccessMode);
  const [embedUrl, setEmbedUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const funnel = readFunnel();
    const selection = checkoutSelection(med, offerId, funnel.plan);
    if (!selection) {
      setError("This treatment isn't available online yet.");
      return;
    }
    const { contact } = funnel;
    if (!contact?.email) {
      setError("Complete the assessment first so we can connect your order to your account.");
      return;
    }
    const email = contact.email;
    const { plan } = selection;
    async function openCheckout(medication: CheckoutMed) {
      const { mode, available } = await checkoutMode({ data: { med: medication, plan, offerId } });
      let sandbox = false;
      if (mode === "test") {
        const { data } = await supabase.auth.getSession();
        sandbox = Boolean(data.session) && (await checkoutAccess().catch(() => null)) === "test";
      }
      if (sandbox && !available) {
        setError(
          "Checkout is unavailable for this treatment option. Please select a different plan.",
        );
        return;
      }
      if (available && (mode === "live" || sandbox)) {
        await navigate({
          to: "/checkout/$med",
          params: { med: medication },
          search: { offer: offerId },
          replace: true,
        });
        return;
      }
      if (offerId || medication === "branded" || !hasFuseProgram(medication)) {
        setError("This treatment isn't available online yet.");
        return;
      }
      const qs = new URLSearchParams(window.location.search);
      const utm: Record<string, string> = {};
      for (const k of [
        "utm_source",
        "utm_medium",
        "utm_campaign",
        "utm_content",
        "gclid",
        "fbclid",
      ]) {
        const v = qs.get(k) ?? sessionStorage.getItem(k);
        if (v) utm[k] = v;
      }
      const { embedUrl } = await start({
        data: {
          ...contact,
          med: medication,
          email,
          leadSessionId: leadSessionId() ?? undefined,
          utm,
        },
      });
      setEmbedUrl(embedUrl);
      window.location.assign(embedUrl);
    }
    void openCheckout(selection.med).catch(() => {
      setError("We couldn't open checkout. Please refresh the page or try again in a minute.");
    });
  }, [med, offerId, start, checkoutMode, checkoutAccess, navigate]);

  useEffect(() => {
    if (!embedUrl) return;
    const origin = new URL(embedUrl).origin;
    const onMsg = (e: MessageEvent) => {
      if (e.origin !== origin) return;
      const type = typeof e.data === "string" ? e.data : (e.data as { type?: string } | null)?.type;
      if (type === "fuse:completed") navigate({ to: "/thank-you" });
    };
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }, [embedUrl, navigate]);

  const name = !offerId && isMedKey(med) ? MEDS[med].co : "Your treatment";
  const assessment =
    isCheckoutMed(med) && (med !== "branded" || offerId) ? { med, offer: offerId } : {};

  return (
    <FunnelShell pct={90} wide title="Start your visit">
      <p className="qsub" style={{ marginBottom: 16 }}>
        {name}: answer a few health questions and complete payment securely. A licensed provider
        usually reviews within 1 day. Not everyone qualifies.
      </p>
      <div className="min-h-28">
        {error ? (
          <p className="qsub" role="alert">
            {error}{" "}
            <Link to="/qualify" search={assessment}>
              Start assessment
            </Link>
            .
          </p>
        ) : embedUrl ? (
          <p className="qsub text-center">
            Taking you to the secure form… <a href={embedUrl}>Tap here if nothing happens</a>.
          </p>
        ) : (
          <FunnelLoading label="Opening your secure form" />
        )}
      </div>
    </FunnelShell>
  );
}
