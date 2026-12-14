import type { SupabaseClient } from "@supabase/supabase-js";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { Database } from "@/integrations/supabase/types";
import {
  assessmentStep1Schema,
  assessmentStep2Schema,
  passesAssessmentStep2,
} from "./assessment-rules";

const slotSchema = z.union([z.literal(1), z.literal(2)]);
const startSchema = z.object({
  slot: slotSchema,
  contact: assessmentStep1Schema,
  screening: assessmentStep2Schema,
});

export type BelugaStagingAssessment = Omit<z.input<typeof startSchema>, "slot">;
export type BelugaStagingSlot = z.infer<typeof slotSchema>;

async function requireStagingBatch(supabase: SupabaseClient<Database>) {
  const { setResponseHeader } = await import("@tanstack/react-start/server");
  setResponseHeader("Cache-Control", "no-store");
  const allowedEmail = process.env.BELUGA_STAGING_WEB_ALLOWED_EMAIL?.trim().toLowerCase();
  const batch = process.env.BELUGA_STAGING_WEB_BATCH?.trim();
  const unavailable = "Beluga staging is not available for this account.";
  if (!allowedEmail || !batch || !/^[A-Za-z0-9_-]{1,56}$/.test(batch)) throw new Error(unavailable);

  const { data, error } = await supabase.auth.getUser();
  const user = data?.user;
  if (error || !user?.email_confirmed_at || user.email?.trim().toLowerCase() !== allowedEmail) {
    throw new Error(unavailable);
  }
  return `web_${batch}`;
}

export const getBelugaStagingVisits = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const batch = await requireStagingBatch(context.supabase);
    const { getBelugaStagingSlot } = await import("./beluga-visits.server");
    const [first, second] = await Promise.all([
      getBelugaStagingSlot(batch, 1),
      getBelugaStagingSlot(batch, 2),
    ]);
    return { 1: first, 2: second };
  });

export type BelugaStagingVisits = Awaited<ReturnType<typeof getBelugaStagingVisits>>;

export const refreshBelugaStagingVisit = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((value: unknown) => slotSchema.parse(value))
  .handler(async ({ context, data: slot }) => {
    const batch = await requireStagingBatch(context.supabase);
    const { getBelugaStagingSlot } = await import("./beluga-visits.server");
    return getBelugaStagingSlot(batch, slot, true);
  });

export const startBelugaStagingVisit = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((value: unknown) => startSchema.parse(value))
  .handler(async ({ context, data: { slot, contact, screening } }) => {
    const batch = await requireStagingBatch(context.supabase);
    if (
      contact.track !== "glp1" ||
      screening.track !== "glp1" ||
      !passesAssessmentStep2(screening)
    ) {
      throw new Error("Complete the weight-loss assessment first.");
    }

    const { belugaIntakeSchema, belugaPreferenceSchema } = await import("./beluga-api.server");
    const preference = belugaPreferenceSchema.omit({ medId: true });
    const configured = process.env.BELUGA_STAGING_WEB_PREFERENCE;
    let values: z.infer<typeof preference>;
    try {
      if (!process.env.BELUGA_STAGING_API_KEY?.trim() || !configured) throw new Error();
      values = preference.parse(JSON.parse(configured));
    } catch {
      throw new Error(
        "The Beluga staging key or sample medication settings are missing or invalid.",
      );
    }
    const input = belugaIntakeSchema.safeParse({
      ...contact,
      pharmacyId: "vsdigital",
      // Beluga's staging medicine ID is distinct from the dashboard favorite label.
      patientPreference: [{ ...values, medId: "l0QYPQnryXaATIUwIEuOycBdGeQLpoFw" }],
    });
    if (!input.success) throw new Error("Check the US phone number and assessment details.");

    const { reserveBelugaStagingSlot, createOrRecoverBelugaVisit } =
      await import("./beluga-visits.server");
    const masterId = await reserveBelugaStagingSlot(batch, slot);
    return createOrRecoverBelugaVisit(masterId, input.data);
  });
