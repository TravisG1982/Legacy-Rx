import { createHash } from "node:crypto";
import { z } from "zod";
import { completedBelugaContact } from "@/features/assessment/assessment.server";
import { belugaApiConfigured, belugaIntakeSchema } from "@/integrations/beluga/beluga-api.server";
import { initialWeightLossSyncStates } from "@/integrations/beluga/beluga-booking.server";
import {
  belugaWebhookEnvironment,
  type BelugaEnvironment,
} from "@/integrations/beluga/beluga-webhook.server";
import { checkoutMed, checkoutTrack, type CheckoutMed } from "@/features/catalog/checkout-med";
import { belugaStateCodes } from "@/features/catalog/beluga-states";
import { tphMonthlyOffer, usesTphMedicine } from "@/features/catalog/tph-monthly.server";
import { brandedPriceId } from "@/features/catalog/branded-pricing";
import {
  checkoutAssessmentRequired,
  checkoutOfferId,
  checkoutStateUnavailable,
} from "./checkout-offer";

// Preserve the server-approved coverage on the order, independent of later catalog edits.
const states = z
  .array(z.string().refine((code) => Object.values(belugaStateCodes).includes(code)))
  .min(1)
  .optional();
export const providerOffer = belugaIntakeSchema
  .pick({
    pharmacyId: true,
    patientPreference: true,
  })
  .extend({
    // Legacy quote hashes and reserved orders include this field. The intake
    // schema strips it before applying the state and visit-type rule.
    syncStates: z.array(z.enum(initialWeightLossSyncStates)).optional(),
    states,
  });
export type ProviderOffer = z.infer<typeof providerOffer>;
export const brandedProviderOffer = providerOffer.extend({
  priceId: brandedPriceId,
  offerId: checkoutOfferId.optional(),
});
export const checkoutOfferSnapshot = brandedProviderOffer.partial({ priceId: true });
type CheckoutOfferSnapshot = z.infer<typeof checkoutOfferSnapshot>;
export type BrandedProviderOffer = z.infer<typeof brandedProviderOffer>;
const catalogOfferSchema = checkoutOfferSnapshot.omit({ offerId: true });
const monthlyOffer = z.union([
  z
    .object({ priceId: brandedPriceId, states, syncStates: providerOffer.shape.syncStates })
    .strict(),
  catalogOfferSchema.extend({ med: checkoutMed, priceId: brandedPriceId }),
]);

const catalogSchema = z.object({
  mode: z.enum(["test", "live"]),
  offers: z.record(z.string(), z.record(z.string(), catalogOfferSchema)).optional(),
  monthlyOffers: z.record(checkoutOfferId, monthlyOffer).optional(),
  previousOffers: z.record(z.string(), z.record(z.string(), providerOffer.strict())).optional(),
});

export function checkoutOfferKey(offer: CheckoutOfferSnapshot) {
  // The database can reorder JSON keys. Use the same field order as the catalog.
  return createHash("sha256")
    .update(JSON.stringify(checkoutOfferSnapshot.parse(offer)))
    .digest("hex");
}

function checkoutCatalog(mode: BelugaEnvironment, med: CheckoutMed) {
  if (checkoutTrack(med) !== "glp1" || !belugaApiConfigured(mode)) return null;
  if (mode === "live" && belugaWebhookEnvironment() !== mode) return null;

  try {
    const catalog = catalogSchema.parse(JSON.parse(process.env.BELUGA_CHECKOUT_CATALOG ?? "{}"));
    return catalog.mode === mode ? catalog : null;
  } catch {
    return null;
  }
}

function catalogOffer<T>(
  offers: Record<string, Record<string, T>> | undefined,
  med: CheckoutMed,
  plan: string,
) {
  return offers && Object.hasOwn(offers, med) && Object.hasOwn(offers[med], plan)
    ? offers[med][plan]
    : null;
}

export function belugaCheckoutOffer(
  mode: BelugaEnvironment,
  med: CheckoutMed,
  plan: string,
  offerId?: string,
): CheckoutOfferSnapshot | null {
  const catalog = checkoutCatalog(mode, med);
  if (!catalog) return null;
  if (med === "branded" && !offerId) return null;
  const entry = offerId
    ? catalog.monthlyOffers?.[offerId]
    : catalogOffer(catalog.offers, med, plan);
  if (!entry || ("med" in entry && entry.med !== med)) return null;
  if (!entry.priceId) {
    return "patientPreference" in entry && !usesTphMedicine(entry.patientPreference) ? entry : null;
  }
  if (plan !== "1") return null;

  const verified = tphMonthlyOffer(entry.priceId, entry.states);
  if (!verified) return null;
  // Preserve the existing snapshot format for in-flight checkouts.
  const favorite = { ...verified, offerId, syncStates: entry.syncStates };
  if (!("patientPreference" in entry)) {
    // Only the live catalog can resolve a short reference to a production Favorite.
    return mode === "live" && med === "branded" ? favorite : null;
  }
  if (entry.patientPreference.length !== 1) return null;
  const offer = brandedProviderOffer.parse({ ...entry, offerId, states: verified.states });
  if (mode === "test") {
    if (usesTphMedicine(offer.patientPreference)) return null;
  } else {
    // Existing full live mappings must agree with the verified Favorite and coverage.
    if (!entry.states || checkoutOfferKey(offer) !== checkoutOfferKey(favorite)) return null;
  }
  return offer;
}

export class AssessmentRequired extends Error {}
export class BrandedOrderReviewRequired extends Error {}
export class OfferUnavailableInState extends Error {}

export function resolveBelugaIntakeOffer(
  mode: BelugaEnvironment,
  med: CheckoutMed,
  plan: string,
  savedOffer?: CheckoutOfferSnapshot,
) {
  // Earlier monthly snapshots can lack coverage. Do not infer it from today's catalog.
  if (med === "branded" && (!savedOffer?.priceId || !savedOffer.offerId))
    throw new BrandedOrderReviewRequired();
  if (
    savedOffer?.priceId &&
    (plan !== "1" || !savedOffer.states || savedOffer.patientPreference.length !== 1)
  )
    throw new BrandedOrderReviewRequired();
  const catalog = savedOffer ? null : checkoutCatalog(mode, med);
  const configured = catalog ? catalogOffer(catalog.offers, med, plan) : null;
  // A pre-cutover order without a snapshot can use the explicitly retained pre-cutover mapping.
  const previous = catalog?.previousOffers ? catalogOffer(catalog.previousOffers, med, plan) : null;
  const offer = savedOffer ?? previous ?? (configured && !configured.priceId ? configured : null);
  if (!offer && (configured?.priceId || catalog?.monthlyOffers)) {
    throw new BrandedOrderReviewRequired();
  }
  if (!offer) throw new Error("This treatment option is unavailable for online checkout.");
  return offer;
}

export async function belugaCheckoutIntake(
  mode: BelugaEnvironment,
  med: CheckoutMed,
  plan: string,
  email: string,
  savedOffer?: CheckoutOfferSnapshot,
) {
  const offer = resolveBelugaIntakeOffer(mode, med, plan, savedOffer);
  if (mode === "test" && usesTphMedicine(offer.patientPreference))
    throw new BrandedOrderReviewRequired();
  const contact = await completedBelugaContact(med, email).catch(() => null);
  const intake = belugaIntakeSchema.safeParse(contact && { ...contact, ...offer });
  if (!intake.success) throw new AssessmentRequired(checkoutAssessmentRequired);
  // The patient may have completed a fresh assessment since paying.
  if (offer.states && !offer.states.includes(belugaStateCodes[intake.data.state])) {
    throw new OfferUnavailableInState(checkoutStateUnavailable);
  }
  return intake.data;
}
