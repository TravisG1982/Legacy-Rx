import { z } from "zod";

// Older paid orders retain their original medication identifier for intake recovery.
const checkoutMed = z.enum(["branded", "sema", "tirz"]);
export type CheckoutMed = z.infer<typeof checkoutMed>;

export function isCheckoutMed(value: unknown): value is CheckoutMed {
  return checkoutMed.safeParse(value).success;
}

export function checkoutSelection(med: string, offerId: string | undefined) {
  if (med !== "branded" || !offerId) return null;
  return { med, offerId, plan: "1", label: "Monthly" } as const;
}
