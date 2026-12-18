import { createHash } from "node:crypto";
import { z } from "zod";
import { completedBelugaContact } from "@/features/assessment/assessment.server";
import { belugaApiConfigured, belugaIntakeSchema } from "@/integrations/beluga/beluga-api.server";
import {
  belugaWebhookEnvironment,
  type BelugaEnvironment,
} from "@/integrations/beluga/beluga-webhook.server";
import type { CheckoutMed } from "@/features/catalog/checkout-med";
import { belugaStateCodes } from "@/features/catalog/beluga-states";
import { initialOffer } from "@/features/catalog/tph-monthly.server";
import { brandedPriceId } from "@/features/catalog/branded-pricing";
import { initialWeightLossSyncStates } from "@/integrations/beluga/beluga-booking.server";
import {
  checkoutAssessmentRequired,
  checkoutStateUnavailable,
  checkoutOfferId,
} from "./checkout-offer";

// Preserve the server-approved coverage on the order, independent of later catalog edits.
const states = z
  .array(z.string().refine((code) => Object.values(belugaStateCodes).includes(code)))
  .min(1)
  .optional();
export const brandedProviderOffer = belugaIntakeSchema
  .pick({
    pharmacyId: true,
    patientPreference: true,
  })
  .extend({
    // Legacy quote hashes and reserved orders include this field. The intake
    // schema strips it before applying the state and visit-type rule.
    syncStates: z.array(z.enum(initialWeightLossSyncStates)).optional(),
    states,
    priceId: brandedPriceId,
    offerId: checkoutOfferId.optional(),
  });

export const checkoutOfferSnapshot = brandedProviderOffer.partial({ priceId: true });
type CheckoutOfferSnapshot = z.infer<typeof checkoutOfferSnapshot>;
export type BrandedProviderOffer = z.infer<typeof brandedProviderOffer>;

export function checkoutOfferKey(offer: CheckoutOfferSnapshot) {
  // The database can reorder JSON keys. Use the same field order as the catalog.
  return createHash("sha256")
    .update(JSON.stringify(checkoutOfferSnapshot.parse(offer)))
    .digest("hex");
}

// Setting payment credentials alone must never start real sales.
export function checkoutEnabled(mode: BelugaEnvironment) {
  if (!belugaApiConfigured(mode) || process.env.BELUGA_WEBHOOK_MODE !== mode) return false;
  return (
    mode === "test" ||
    (process.env.STRIPE_LIVE_CHECKOUT_ENABLED === "true" && belugaWebhookEnvironment() === mode)
  );
}

export function belugaCheckoutOffer(
  mode: BelugaEnvironment,
  med: CheckoutMed,
  plan: string,
  offerId?: string,
) {
  if (med !== "branded" || plan !== "1" || !checkoutEnabled(mode)) return null;
  const offer = initialOffer(offerId);
  return offer ? brandedProviderOffer.parse(offer) : null;
}

export class AssessmentRequired extends Error {}
export class BrandedOrderReviewRequired extends Error {}
export class OfferUnavailableInState extends Error {}

function resolveBelugaIntakeOffer(
  med: CheckoutMed,
  plan: string,
  savedOffer?: CheckoutOfferSnapshot,
) {
  // Earlier monthly snapshots can lack coverage. Do not infer it from today's catalog.
  if (!savedOffer || (med === "branded" && (!savedOffer.priceId || !savedOffer.offerId)))
    throw new BrandedOrderReviewRequired();
  if (
    savedOffer.priceId &&
    (plan !== "1" || !savedOffer.states || savedOffer.patientPreference.length !== 1)
  )
    throw new BrandedOrderReviewRequired();
  return savedOffer;
}

export async function belugaCheckoutIntake(
  mode: BelugaEnvironment,
  med: CheckoutMed,
  plan: string,
  email: string,
  savedOffer?: CheckoutOfferSnapshot,
  purpose: "checkout" | "intake" = "intake",
) {
  const offer = resolveBelugaIntakeOffer(med, plan, savedOffer);
  const contact = await completedBelugaContact(
    med,
    email,
    purpose === "checkout" ? { mode, offerId: offer.offerId } : undefined,
  ).catch(() => null);
  const intake = belugaIntakeSchema.safeParse(contact && { ...contact, ...offer });
  if (!intake.success) throw new AssessmentRequired(checkoutAssessmentRequired);
  // The patient may have completed a fresh assessment since paying.
  if (offer.states && !offer.states.includes(belugaStateCodes[intake.data.state])) {
    throw new OfferUnavailableInState(checkoutStateUnavailable);
  }
  return intake.data;
}

/** Old orders use their snapshot. New weight-loss orders require an explicit monthly offer. */
export async function requireMonthlyCheckout(
  { mode, viewer }: { mode: BelugaEnvironment; viewer: { email: string } | null },
  {
    med,
    plan,
    offerId,
    email,
  }: { med: CheckoutMed; plan: string; offerId?: string; email: string },
) {
  if (viewer && viewer.email !== email) {
    throw new Error("Use the same email for your assessment and account.");
  }
  const offer = belugaCheckoutOffer(mode, med, plan, offerId);
  if (!offer) throw new Error("This plan is unavailable.");
  await belugaCheckoutIntake(mode, med, plan, email, offer, "checkout");
  return offer;
}
