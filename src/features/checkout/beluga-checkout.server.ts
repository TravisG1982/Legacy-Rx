import { createHash } from "node:crypto";
import { z } from "zod";
import { completedBelugaContact } from "@/features/assessment/assessment.server";
import { belugaApiConfigured, belugaIntakeSchema } from "@/integrations/beluga/beluga-api.server";
import {
  belugaWebhookEnvironment,
  type BelugaEnvironment,
} from "@/integrations/beluga/beluga-webhook.server";
import { MED_INFO, MED_KEYS, STATE_CODES, type MedKey } from "@/features/catalog/legacyrx-data";
import { brandedPriceId } from "@/features/catalog/branded-pricing";
import {
  checkoutAssessmentRequired,
  checkoutOfferId,
  checkoutStateUnavailable,
} from "./checkout-offer";

export const providerOffer = belugaIntakeSchema.pick({ pharmacyId: true, patientPreference: true });
export type ProviderOffer = z.infer<typeof providerOffer>;
export const brandedProviderOffer = providerOffer.extend({
  priceId: brandedPriceId,
  offerId: checkoutOfferId.optional(),
});
export const checkoutOfferSnapshot = brandedProviderOffer.partial({ priceId: true });
export type BrandedProviderOffer = z.infer<typeof brandedProviderOffer>;
const catalogOfferSchema = checkoutOfferSnapshot.omit({ offerId: true }).extend({
  states: z
    .array(z.string().refine((code) => Object.values(STATE_CODES).includes(code)))
    .min(1)
    .optional(),
});
type CheckoutProviderOffer = z.infer<typeof catalogOfferSchema> & { offerId?: string };

export function brandedOfferKey(offer: BrandedProviderOffer) {
  return createHash("sha256").update(JSON.stringify(offer)).digest("hex");
}

const catalogSchema = z.object({
  mode: z.enum(["test", "live"]),
  offers: z.record(z.string(), z.record(z.string(), catalogOfferSchema)).optional(),
  monthlyOffers: z
    .record(
      checkoutOfferId,
      catalogOfferSchema.extend({
        med: z.enum(MED_KEYS),
        priceId: brandedPriceId,
      }),
    )
    .optional(),
  previousOffers: z.record(z.string(), z.record(z.string(), providerOffer.strict())).optional(),
});

function checkoutCatalog(mode: BelugaEnvironment, med: MedKey) {
  if (MED_INFO[med].track !== "glp1" || !belugaApiConfigured(mode)) return null;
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
  med: MedKey,
  plan: string,
) {
  return offers && Object.hasOwn(offers, med) && Object.hasOwn(offers[med], plan)
    ? offers[med][plan]
    : null;
}

export function belugaCheckoutOffer(
  mode: BelugaEnvironment,
  med: MedKey,
  plan: string,
  offerId?: string,
): CheckoutProviderOffer | null {
  const catalog = checkoutCatalog(mode, med);
  if (!catalog) return null;
  const entry = offerId ? catalog.monthlyOffers?.[offerId] : undefined;
  const offer = offerId
    ? entry?.med === med && {
        ...brandedProviderOffer.parse({ ...entry, offerId }),
        states: entry.states,
      }
    : catalogOffer(catalog.offers, med, plan);
  if (!offer) return null;
  if (
    offer.priceId &&
    (plan !== "1" || offer.patientPreference.length !== 1 || (mode === "live" && !offer.states))
  )
    return null;
  return offer;
}

export class AssessmentRequired extends Error {}
export class BrandedOrderReviewRequired extends Error {}
export class OfferUnavailableInState extends Error {}

export async function validateCheckoutIntake(
  mode: BelugaEnvironment,
  med: MedKey,
  plan: string,
  email: string,
  offer: CheckoutProviderOffer,
) {
  const intake = await belugaCheckoutIntake(mode, med, plan, email, offer);
  if (offer.states && !offer.states.includes(STATE_CODES[intake.state])) {
    throw new OfferUnavailableInState(checkoutStateUnavailable);
  }
}

export function resolveBelugaIntakeOffer(
  mode: BelugaEnvironment,
  med: MedKey,
  plan: string,
  savedOffer?: z.infer<typeof providerOffer>,
) {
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
  med: MedKey,
  plan: string,
  email: string,
  savedOffer?: ProviderOffer,
) {
  const offer = resolveBelugaIntakeOffer(mode, med, plan, savedOffer);
  const contact = await completedBelugaContact(med, email).catch(() => null);
  const intake = belugaIntakeSchema.safeParse(contact && { ...contact, ...offer });
  if (!intake.success) throw new AssessmentRequired(checkoutAssessmentRequired);
  return intake.data;
}
