import { checkoutOfferId } from "@/features/checkout/checkout-offer";
import { isPlanId, type PlanId } from "@/features/catalog/monthly-plans";
import { z } from "zod";
import { dateOfBirthStatus } from "./date-of-birth";
import { belugaStates } from "@/features/catalog/beluga-states";
import { CONTRAINDICATIONS } from "@/features/catalog/legacyrx-data";

const track = z.literal("glp1");
const planId = z.custom<PlanId>(isPlanId);

export const assessmentProgressSchema = z
  .object({
    track,
    product: planId.optional(),
    offerId: checkoutOfferId.optional(),
  })
  .refine(({ product, offerId }) => !product || !offerId);

export const assessmentStep1Schema = z
  .object({
    track,
    product: planId.optional(),
    state: z.string(),
    firstName: z.string().trim().min(1).max(100),
    lastName: z.string().trim().min(1).max(100),
    email: z.string().trim().email().max(255),
    phone: z
      .string()
      .refine((value) => value.replace(/\D/g, "").length === 10, "Enter a valid US phone number."),
    age18: z.literal("yes"),
    dateOfBirth: z.string(),
    onGlp1: z.enum(["yes", "no"]),
    emailConsent: z.literal(true),
    emailMarketingConsent: z.boolean(),
    smsConsent: z.boolean(),
  })
  .refine(({ state }) => belugaStates.includes(state), {
    path: ["state"],
    message: "Select a valid state.",
  })
  .refine(({ dateOfBirth }) => dateOfBirthStatus(dateOfBirth) === "adult", {
    path: ["dateOfBirth"],
    message: "Enter a valid date of birth for age 18+.",
  });

export const assessmentStep2Schema = z.object({
  track,
  product: planId.optional(),
  none: z.boolean(),
  conditions: z.array(z.number().int().nonnegative()).max(CONTRAINDICATIONS.length),
});

export function passesAssessmentStep2(input: z.infer<typeof assessmentStep2Schema>): boolean {
  return input.none && input.conditions.length === 0;
}
