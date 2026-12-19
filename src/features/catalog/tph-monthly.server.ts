import { monthlyPlans, type PlanId } from "./monthly-plans";
import type { BelugaIntake } from "@/integrations/beluga/beluga-api.server";

type Preference = BelugaIntake["patientPreference"][number];
type Coverage = { prescribing: readonly string[]; shipping: readonly string[] };

// Beluga Airtable, TPH, 2026-12-17. Both fields matched for every Medicine Id below.
// Keep this snapshot independent of any states added to the assessment in the future.
const verifiedStates = [
  "AL",
  "AK",
  "AZ",
  "AR",
  "CA",
  "CO",
  "CT",
  "DE",
  "DC",
  "FL",
  "GA",
  "HI",
  "ID",
  "IL",
  "IN",
  "IA",
  "KS",
  "KY",
  "LA",
  "ME",
  "MD",
  "MA",
  "MI",
  "MN",
  "MS",
  "MO",
  "MT",
  "NE",
  "NV",
  "NH",
  "NJ",
  "NM",
  "NY",
  "NC",
  "ND",
  "OH",
  "OK",
  "OR",
  "PA",
  "RI",
  "SC",
  "SD",
  "TN",
  "TX",
  "UT",
  "VT",
  "VA",
  "WA",
  "WV",
  "WI",
  "WY",
];
const nationwide: Coverage = { prescribing: verifiedStates, shipping: verifiedStates };

export function coveredStates({ prescribing, shipping }: Coverage, allowed?: string[]) {
  return prescribing.filter(
    (code) => shipping.includes(code) && (!allowed || allowed.includes(code)),
  );
}

const wegovy = "Wegovy Subcutaneous Solution Auto-injector";
const wegovyHD = "Wegovy HD Subcutaneous Solution Auto-injector";
const wegovyTablet = "Wegovy Oral Tablet";
const zepbound = "Zepbound KwikPen Subcutaneous Solution Pen-injector";
const foundayo = "Foundayo Oral Tablet";

function favorite(
  name: string,
  strength: string,
  quantity: string,
  daysSupply: string,
  medId: string,
  coverage: Coverage,
) {
  const preference: Preference = { name, strength, quantity, refills: "0", medId, daysSupply };
  return { preference, coverage };
}

// LegacyRX Favorites, 2026-12-17. Use the API fields verbatim, including 28 vs 30 days.
// Keys reference editable branded_monthly_prices. Only first orders are mapped.
// prettier-ignore
const monthly = new Map([
  ["wegovy-injection-0.25", favorite(wegovy, "0.25 MG/0.5ML", "2", "28", "bs8rsoKxTrHBWDh2sefROWeRszT0Jz9k", nationwide)],
  ["wegovy-injection-0.5", favorite(wegovy, "0.5 MG/0.5ML", "2", "30", "v6CsSHWH0OjDrbmUgLvZQk6NkKAa09m3", nationwide)],
  ["wegovy-injection-1", favorite(wegovy, "1 MG/0.5ML", "2", "28", "jXZxroGYeChziDLEmZLXOGMCTfhKi5oq", nationwide)],
  ["wegovy-injection-1.7", favorite(wegovy, "1.7 MG/0.75ML", "3", "28", "kPQrFfFgkZZgsboG3SHHzbYfLhQ5d175", nationwide)],
  ["wegovy-injection-2.4", favorite(wegovy, "2.4 MG/0.75ML", "3", "28", "v2eVv9efFX2EyFBCxqfj6T59ZZipF18f", nationwide)],
  ["wegovy-injection-7.2", favorite(wegovyHD, "7.2 MG/0.75ML", "4", "28", "MGFV7jXYRQaF1HTqL8DDuoSy7uP4ZydX", nationwide)],
  ["wegovy-tablet-1.5", favorite(wegovyTablet, "1.5 MG", "30", "30", "EtIlBoCawPi78hwtOV7Cgex0RkqpkUMu", nationwide)],
  ["wegovy-tablet-4", favorite(wegovyTablet, "4 MG", "30", "30", "8uYDO20WR0dyYZ9ORvZJOjrKLtIOZIlL", nationwide)],
  ["wegovy-tablet-9", favorite(wegovyTablet, "9 MG", "30", "30", "SgkUjvbvtOwIv7TXmvvhXGBWulFry5B5", nationwide)],
  ["wegovy-tablet-25", favorite(wegovyTablet, "25 MG", "30", "30", "uzSBeqafgR5xPDN7KXNweTfThGek3sI8", nationwide)],
  ["zepbound-injection-2.5", favorite(zepbound, "2.5 MG/0.6ML", "2.4", "28", "QacIJY9NbfnYwuSXngKnHUGuRWRk7Q0D", nationwide)],
  ["zepbound-injection-5", favorite(zepbound, "5 MG/0.6ML", "2.4", "28", "LXJCTh5bxLGct6QovKuWvrN4omRhrKq8", nationwide)],
  ["zepbound-injection-7.5", favorite(zepbound, "7.5 MG/0.6ML", "2.4", "28", "f6ZE0zhJffsdEgzpq29eADkHLsFQAWVC", nationwide)],
  ["zepbound-injection-10", favorite(zepbound, "10 MG/0.6ML", "2.4", "28", "BbwEF6nJmMJUoH2VTpQqtGACZlKBQXYk", nationwide)],
  ["zepbound-injection-12.5", favorite(zepbound, "12.5 MG/0.6ML", "2.4", "28", "QVbCM6OaVNHajv6F0kqWpge6VHRU9PKA", nationwide)],
  ["zepbound-injection-15", favorite(zepbound, "15 MG/0.6ML", "2.4", "28", "mYBhcyN4z4WtJ0rlCKExfkLshDWc2dSO", nationwide)],
  ["foundayo-tablet-0.8", favorite(foundayo, "0.8 MG", "30", "30", "QDjNR2OLttJYFkVW5XkSEo3lTz8pqfdh", nationwide)],
  ["foundayo-tablet-2.5", favorite(foundayo, "2.5 MG", "30", "30", "hrW4CzA7LdvPwaMgHBvi06M8RTdvdP1P", nationwide)],
  ["foundayo-tablet-5.5", favorite(foundayo, "5.5 MG", "30", "30", "Wq6v6ek4uSUTQvmdPx4A150skDx0dRBI", nationwide)],
  ["foundayo-tablet-9", favorite(foundayo, "9 MG", "30", "30", "0YYhsgoi2UFsqyL7swQZVnaSdi3DXT2s", nationwide)],
  ["foundayo-tablet-14.5", favorite(foundayo, "14.5 MG", "30", "30", "K950dvcqhz0UapuauiGkojDb4finqSXB", nationwide)],
  ["foundayo-tablet-17.2", favorite(foundayo, "17.2 MG", "30", "30", "UOfrTahAU50TkSxRfsTdIMUW9ZOVdH1J", nationwide)],
]);

export const tphMonthlyPriceIds = [...monthly.keys()];
export const tphMonthlyRates = Array.from(monthly, ([priceId, { coverage }]) => ({
  priceId,
  states: coveredStates(coverage),
}));

export function tphMonthlyOffer(priceId: string, allowed?: string[]) {
  const item = monthly.get(priceId);
  if (!item) return null;
  const states = coveredStates(item.coverage, allowed);
  if (!states.length) return null;
  return {
    priceId,
    pharmacyId: "271328",
    patientPreference: [{ ...item.preference }],
    states,
  };
}

// One initial offer per plan. A change of strength requires its own offer ID.
// The other strengths stay in Favorites and in the editable price table.
const initial: Record<PlanId, { strength: string; offerId: string }> = {
  "wegovy-injection": { strength: "0.25", offerId: "b05d32f4-e3ad-45f2-afbc-6b2a7082c3b7" },
  "wegovy-tablet": { strength: "1.5", offerId: "59625fd5-e824-4135-8260-f364aa0b3767" },
  "zepbound-injection": { strength: "2.5", offerId: "58df95a6-dce4-48c2-9e28-e5567779a3be" },
  "foundayo-tablet": { strength: "0.8", offerId: "eedb2990-537a-4094-8cd9-a5ccab5690f0" },
};

export const initialOffers = monthlyPlans.map(({ id: product }) => {
  const { strength, offerId } = initial[product];
  const favorite = tphMonthlyOffer(product + "-" + strength);
  if (!favorite) throw new Error("Initial offer has no verified TPH coverage.");
  return { product, offerId, ...favorite };
});

export function initialOffer(offerId: string | undefined) {
  return initialOffers.find((offer) => offer.offerId === offerId);
}
