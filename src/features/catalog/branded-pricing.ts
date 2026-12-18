import { z } from "zod";
import type { Tables } from "@/integrations/supabase/types";

export const brandedPriceId = z
  .string()
  .max(40)
  .regex(/^[a-z0-9]+-[a-z]+-[0-9]+(?:\.[0-9]+)?$/);
export const includedConsultationCents = 4_900;
export const brandedMonthlyPriceCents = z
  .number()
  .int()
  .min(includedConsultationCents)
  .max(99_999_999);
export type BrandedPrice = Tables<"branded_monthly_prices">;

const dollars = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
});

export function formatMonthlyPrice(cents: number) {
  return dollars.format(cents / 100).replace(/\.00$/, "");
}

export const consultationFee = formatMonthlyPrice(includedConsultationCents);
