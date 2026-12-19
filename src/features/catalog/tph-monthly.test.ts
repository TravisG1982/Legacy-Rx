import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { belugaCheckoutOffer } from "@/features/checkout/beluga-checkout.server";
import { stripeCheckoutMode } from "@/features/checkout/stripe-checkout-config.server";
import { checkoutSelection, isCheckoutMed } from "./checkout-med";
import { readMonthlyListings, requireMonthlyCoverage } from "./monthly-plans.server";
import {
  coveredStates,
  initialOffers,
  tphMonthlyOffer,
  tphMonthlyPriceIds,
} from "./tph-monthly.server";

vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: () => ({
      select: () => ({
        in: (_field: string, ids: string[]) => ({
          data: ids.map((id) => ({ id, amount_cents: 34900 })),
          error: null,
        }),
      }),
    }),
  },
}));

const { offerId, priceId } = initialOffers.find((o) => o.product === "foundayo-tablet")!;

beforeEach(() => {
  vi.stubEnv("STRIPE_LIVE_CHECKOUT_ENABLED", "false");
  vi.stubEnv("BELUGA_PRODUCTION_API_KEY", "synthetic-live-key");
  vi.stubEnv("BELUGA_STAGING_API_KEY", "synthetic-test-key");
  vi.stubEnv("BELUGA_WEBHOOK_ENABLED", "true");
  vi.stubEnv("BELUGA_WEBHOOK_MODE", "live");
  vi.stubEnv("BELUGA_WEBHOOK_SECRET", "synthetic-webhook-secret-for-tests");
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw new Error("Unexpected outbound request");
    }),
  );
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("requires both prescribing and shipping and only allows a deployment to narrow them", () => {
  const coverage = { prescribing: ["KS", "FL", "DC"], shipping: ["DC", "FL", "NY"] };
  expect(coveredStates(coverage)).toEqual(["FL", "DC"]);
  expect(coveredStates(coverage, ["KS", "NY", "DC"])).toEqual(["DC"]);
  expect(coveredStates(coverage, [])).toEqual([]);
  expect(coveredStates({ ...coverage, shipping: [] })).toEqual([]);
  expect(coveredStates({ ...coverage, prescribing: [] })).toEqual([]);
  expect(tphMonthlyOffer(priceId, ["PR"])).toBeNull();
});

it("keeps a selected month separate from saved multi-month plans and never defaults a brand", () => {
  expect(checkoutSelection("branded", offerId)).toEqual({
    offerId,
    med: "branded",
    plan: "1",
    label: "Monthly",
  });
  expect(checkoutSelection("branded", undefined)).toBeNull();
  expect(checkoutSelection("sema", undefined)).toBeNull();
  expect(checkoutSelection("sema", offerId)).toBeNull();
  expect(checkoutSelection("tirz", undefined)).toBeNull();
  for (const med of ["trt_inj", "enclo", "nad", "tadalafil", "sildenafil", "estradiol"]) {
    expect(isCheckoutMed(med)).toBe(false);
    expect(checkoutSelection(med, undefined)).toBeNull();
    expect(checkoutSelection(med, offerId)).toBeNull();
  }
  expect(checkoutSelection("unknown", offerId)).toBeNull();
});

it("requires explicit activation, the branded route, one month, the matching ID and live receiver", () => {
  const selected = () => belugaCheckoutOffer("live", "branded", "1", offerId);
  expect(selected()).toBeNull();
  vi.stubEnv("STRIPE_LIVE_CHECKOUT_ENABLED", "true");
  expect(selected()).toEqual({ ...tphMonthlyOffer(priceId), offerId });
  expect(belugaCheckoutOffer("test", "branded", "1", offerId)).toBeNull();
  expect(belugaCheckoutOffer("live", "sema", "1", offerId)).toBeNull();
  expect(belugaCheckoutOffer("live", "branded", "3", offerId)).toBeNull();
  expect(belugaCheckoutOffer("live", "branded", "1")).toBeNull();
  expect(belugaCheckoutOffer("live", "branded", "1", crypto.randomUUID())).toBeNull();
  vi.stubEnv("BELUGA_WEBHOOK_ENABLED", "false");
  expect(selected()).toBeNull();
  vi.stubEnv("BELUGA_WEBHOOK_ENABLED", "true");
  vi.stubEnv("BELUGA_WEBHOOK_MODE", "test");
  expect(selected()).toBeNull();
  expect(belugaCheckoutOffer("test", "branded", "1", offerId)).toEqual({
    ...tphMonthlyOffer(priceId),
    offerId,
  });
});

it.each(["test", "live"] as const)("keeps unselected strengths out of %s checkout", (mode) => {
  vi.stubEnv("STRIPE_LIVE_CHECKOUT_ENABLED", "true");
  vi.stubEnv("BELUGA_WEBHOOK_MODE", mode);
  expect(tphMonthlyPriceIds).toHaveLength(22);
  expect(initialOffers).toHaveLength(4);
  expect(new Set(initialOffers.map((o) => o.offerId)).size).toBe(4);
  for (const id of tphMonthlyPriceIds) {
    const offer = tphMonthlyOffer(id)!;
    expect(offer.states).toHaveLength(51);
    expect(belugaCheckoutOffer(mode, "branded", "1", id)).toBeNull();
    expect(belugaCheckoutOffer(mode, "branded", "1", offer.patientPreference[0].medId)).toBeNull();
  }
});

it("keeps the source-specific quantities, days and device names", () => {
  const preference = (key: string) => tphMonthlyOffer(key)!.patientPreference[0];
  expect(preference("wegovy-injection-0.5")).toMatchObject({ daysSupply: "30", quantity: "2" });
  expect(preference("wegovy-injection-7.2")).toMatchObject({
    name: "Wegovy HD Subcutaneous Solution Auto-injector",
    daysSupply: "28",
    quantity: "4",
  });
  expect(preference("zepbound-injection-12.5")).toMatchObject({
    name: "Zepbound KwikPen Subcutaneous Solution Pen-injector",
    daysSupply: "28",
    quantity: "2.4",
  });
  expect(preference(priceId)).toMatchObject({ daysSupply: "30", quantity: "30" });
});

it.each([null, "test", "live"] as const)(
  "publishes the full catalog even if Stripe mode is %s and checkout is off",
  async (mode) => {
    vi.stubEnv("STRIPE_SECRET_KEY", mode ? "sk_" + mode + "_synthetic" : "");
    vi.stubEnv("STRIPE_WEBHOOK_SECRET", "whsec_synthetic");
    vi.stubEnv("BELUGA_PRODUCTION_API_KEY", "");
    vi.stubEnv("BELUGA_WEBHOOK_ENABLED", "false");
    expect(stripeCheckoutMode()).toBe(mode);
    const plans = await readMonthlyListings();
    expect(plans.flatMap((p) => p.rates)).toHaveLength(22);
    expect(plans.flatMap((p) => p.rates.filter((r) => r.starting).map((r) => r.strength))).toEqual([
      "0.25 mg",
      "1.5 mg",
      "2.5 mg",
      "0.8 mg",
    ]);
    expect(belugaCheckoutOffer("live", "branded", "1", offerId)).toBeNull();
    await expect(requireMonthlyCoverage("foundayo-tablet", "Florida")).resolves.toBeUndefined();
    await expect(requireMonthlyCoverage("foundayo-tablet", "Puerto Rico")).rejects.toThrow(
      "unavailable",
    );
    expect(fetch).not.toHaveBeenCalled();
  },
);

it.each(["BELUGA_STAGING_API_KEY", "BELUGA_WEBHOOK_MODE"] as const)(
  "rejects Sandbox checkout without %s",
  (key) => {
    vi.stubEnv("BELUGA_WEBHOOK_MODE", "test");
    vi.stubEnv(key, "");
    expect(belugaCheckoutOffer("test", "branded", "1", offerId)).toBeNull();
  },
);

it.each([
  "BELUGA_PRODUCTION_API_KEY",
  "BELUGA_WEBHOOK_SECRET",
  "BELUGA_WEBHOOK_MODE",
  "STRIPE_LIVE_CHECKOUT_ENABLED",
] as const)("rejects live checkout without %s", (key) => {
  vi.stubEnv("STRIPE_LIVE_CHECKOUT_ENABLED", "true");
  vi.stubEnv(key, "");
  expect(belugaCheckoutOffer("live", "branded", "1", offerId)).toBeNull();
});

it.each(["sema", "tirz"] as const)("recognizes a historical %s order only for recovery", (med) => {
  expect(isCheckoutMed(med)).toBe(true);
  expect(belugaCheckoutOffer("test", med, "1", offerId)).toBeNull();
  expect(checkoutSelection(med, undefined)).toBeNull();
});
