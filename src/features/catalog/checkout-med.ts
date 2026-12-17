import { z } from "zod";
import { MED_INFO, MED_KEYS, MEDS, type Plan, type Track } from "./legacyrx-data";

// A monthly brand is selected by an opaque offer ID. It has no Fuse program or legacy price.
export const checkoutMed = z.enum([...MED_KEYS, "branded"]);
export type CheckoutMed = z.infer<typeof checkoutMed>;

export function isCheckoutMed(value: unknown): value is CheckoutMed {
  return checkoutMed.safeParse(value).success;
}

export function checkoutTrack(med: CheckoutMed): Track {
  return med === "branded" ? "glp1" : MED_INFO[med].track;
}

export function checkoutSelection(med: string, offerId: string | undefined, saved: Plan["id"]) {
  if (!isCheckoutMed(med)) return null;
  if (offerId) return { med, plan: "1" as const, label: "Monthly" };
  if (med === "branded") return null;
  const plans = MEDS[med].plans;
  const plan = plans.find((item) => item.id === saved) ?? plans[0];
  return plan ? { med, plan: plan.id, label: plan.label } : null;
}
