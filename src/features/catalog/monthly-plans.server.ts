import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { brandedMonthlyPriceCents, type BrandedPrice } from "./branded-pricing";
import { belugaStateCodes } from "./beluga-states";
import { coversState, monthlyPlans, type PlanId, type PlanListing } from "./monthly-plans";
import { initialOffers, tphMonthlyPriceIds, tphMonthlyRates } from "./tph-monthly.server";

type PriceRow = Pick<BrandedPrice, "id" | "amount_cents">;

const startingPriceIds = new Set(initialOffers.map(({ priceId }) => priceId));

// Show every mapped strength. Only the configured starting rate opens checkout.
// Provider mappings, offer IDs and price history stay on the server.
export function monthlyListings(
  rows: PriceRow[],
  offers: readonly { priceId: string; states: readonly string[] }[] = tphMonthlyRates,
): PlanListing[] {
  const prices = new Map(rows.map((row) => [row.id, row.amount_cents]));
  return monthlyPlans.map(({ id }) => {
    const prefix = id + "-";
    const rates = offers
      .filter(({ priceId }) => priceId.startsWith(prefix))
      .map(({ priceId: key, states: coverage }) => {
        const price = brandedMonthlyPriceCents.safeParse(prices.get(key));
        const amountCents = coverage.length && price.success ? price.data : null;
        return {
          strength: key.slice(prefix.length) + " mg",
          starting: startingPriceIds.has(key),
          amountCents,
          states: amountCents === null ? [] : coverage,
        };
      });
    return { id, rates };
  });
}

export async function readMonthlyListings() {
  const { data, error } = await supabaseAdmin
    .from("branded_monthly_prices")
    .select("id,amount_cents")
    .in("id", tphMonthlyPriceIds);
  if (error || !data) throw new Error("Monthly pricing is unavailable.");
  return monthlyListings(data);
}

export async function requireMonthlyCoverage(product: PlanId, state: string) {
  const listings = await readMonthlyListings();
  if (
    !coversState(
      listings.find((item) => item.id === product),
      belugaStateCodes[state],
    )
  ) {
    throw new Error("This plan is unavailable in your state.");
  }
}
