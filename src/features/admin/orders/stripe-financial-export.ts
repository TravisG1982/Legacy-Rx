import { z } from "zod";

export const stripeTransactionKinds = [
  "all",
  "payment",
  "refund",
  "dispute",
  "payout",
  "adjustment",
] as const;

export const stripeTransactionStatuses = [
  "all",
  "succeeded",
  "pending",
  "failed",
  "canceled",
  "requires_action",
  "available",
  "in_transit",
  "paid",
  "needs_response",
  "under_review",
  "won",
  "lost",
  "prevented",
  "warning_needs_response",
  "warning_under_review",
  "warning_closed",
] as const;

export const stripeFinancialFilter = z
  .object({
    from: z.union([z.string().date(), z.literal("")]),
    through: z.union([z.string().date(), z.literal("")]),
    kind: z.enum(stripeTransactionKinds),
    status: z.enum(stripeTransactionStatuses),
    sandbox: z.boolean(),
    payoutId: z
      .string()
      .trim()
      .max(128)
      .regex(/^po_[A-Za-z0-9]+$/)
      .optional(),
  })
  .refine(({ from, through, payoutId }) => payoutId || (from && through && from <= through));

export type StripeFinancialFilter = z.infer<typeof stripeFinancialFilter>;
