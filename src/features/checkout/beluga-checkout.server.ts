import { z } from "zod";
import { completedBelugaContact } from "@/features/assessment/assessment.server";
import { belugaApiConfigured, belugaIntakeSchema } from "@/integrations/beluga/beluga-api.server";
import { belugaWebhookEnvironment, type BelugaEnvironment } from "@/integrations/beluga/beluga-webhook.server";
import { MED_INFO, type MedKey } from "@/features/catalog/legacyrx-data";

const catalogSchema = z.object({
  mode: z.enum(["test", "live"]),
  offers: z.record(
    z.string(),
    z.record(z.string(), belugaIntakeSchema.pick({ pharmacyId: true, patientPreference: true })),
  ),
});

export function belugaCheckoutOffer(mode: BelugaEnvironment, med: MedKey, plan: string) {
  if (MED_INFO[med].track !== "glp1" || !belugaApiConfigured(mode)) return null;
  if (mode === "live" && belugaWebhookEnvironment() !== mode) return null;

  try {
    const { mode: catalogMode, offers } = catalogSchema.parse(
      JSON.parse(process.env.BELUGA_CHECKOUT_CATALOG ?? "{}"),
    );
    return catalogMode === mode &&
      Object.hasOwn(offers, med) &&
      Object.hasOwn(offers[med] ?? {}, plan)
      ? (offers[med]?.[plan] ?? null)
      : null;
  } catch {
    return null;
  }
}

export class AssessmentRequired extends Error {}

export async function belugaCheckoutIntake(
  mode: BelugaEnvironment,
  med: MedKey,
  plan: string,
  email: string,
) {
  const offer = belugaCheckoutOffer(mode, med, plan);
  if (!offer) throw new Error("This treatment option is unavailable for online checkout.");
  const contact = await completedBelugaContact(med, email).catch(() => null);
  const intake = belugaIntakeSchema.safeParse(contact && { ...contact, ...offer });
  if (!intake.success) throw new AssessmentRequired("Confirm your assessment details first.");
  return intake.data;
}
