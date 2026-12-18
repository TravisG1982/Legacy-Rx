import { setResponseHeader } from "@tanstack/react-start/server";
import type { PlanId } from "@/features/catalog/monthly-plans";
import { initialOffers } from "@/features/catalog/tph-monthly.server";
import { checkoutEnabled } from "@/features/checkout/beluga-checkout.server";
import { checkoutViewer, isSandboxViewer } from "@/features/checkout/checkout-viewer.server";
import { stripeCheckoutMode } from "@/features/checkout/stripe-checkout-config.server";

export async function monthlyCheckout(product?: PlanId) {
  if (!product) return null;
  setResponseHeader("Cache-Control", "no-store");
  const mode = stripeCheckoutMode();
  if (!mode || !checkoutEnabled(mode)) return null;
  const viewer = await checkoutViewer();
  if (mode === "test" && !isSandboxViewer(viewer)) return null;
  const offer = initialOffers.find((item) => item.product === product);
  return offer ? { offerId: offer.offerId, mode, email: viewer?.email } : null;
}
