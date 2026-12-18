import { z } from "zod";
import { includedConsultationCents, stripePriceCents } from "@/features/catalog/branded-pricing";

export const consultationFee = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 0,
}).format(includedConsultationCents / 100);

// Bump when the terms or the included fee change. Stale pages must be reviewed again.
export const refundPolicyVersion = "2026-12-18.v2";
export const checkoutReview = z.object({
  accepted: z.literal(true),
  version: z.literal(refundPolicyVersion),
  quotedAmount: stripePriceCents.min(includedConsultationCents),
});
export type CheckoutReview = z.infer<typeof checkoutReview>;
