import { z } from "zod";
import type { Tables } from "@/integrations/supabase/types";

export const brandedPriceId = z
  .string()
  .max(40)
  .regex(/^[a-z0-9]+-[a-z]+-[0-9]+(?:\.[0-9]+)?$/);
export const stripePriceCents = z.number().int().min(50).max(99_999_999);
export const includedConsultationCents = 4_900;
export const brandedMonthlyPriceCents = stripePriceCents.min(includedConsultationCents);
export type BrandedPrice = Tables<"branded_monthly_prices">;
