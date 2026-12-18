import { z } from "zod";
import { brandedMonthlyPriceCents } from "@/features/catalog/branded-pricing";

export { consultationFee } from "@/features/catalog/branded-pricing";

// Bump when the terms or the included fee change. Stale pages must be reviewed again.
export const refundPolicyVersion = "2026-12-18.v2";
export const checkoutReview = z.object({
  accepted: z.literal(true),
  version: z.literal(refundPolicyVersion),
  quotedAmount: brandedMonthlyPriceCents,
});
export type CheckoutReview = z.infer<typeof checkoutReview>;
