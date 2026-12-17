import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { belugaCheckoutOffer } from "@/features/checkout/beluga-checkout.server";
import { coveredStates, tphMonthlyOffer } from "./tph-monthly.server";
import { checkoutSelection } from "./checkout-med";

const offerId = "809444ac-5671-47dc-9df6-a14ce63eae4d";
const priceId = "foundayo-tablet-0.8";

function configure(entry: unknown, mode = "live") {
  vi.stubEnv(
    "BELUGA_CHECKOUT_CATALOG",
    JSON.stringify({ mode, monthlyOffers: { [offerId]: entry } }),
  );
}

beforeEach(() => {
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
  expect(checkoutSelection("branded", offerId, "3")).toEqual({
    med: "branded",
    plan: "1",
    label: "Monthly",
  });
  expect(checkoutSelection("branded", undefined, "3")).toBeNull();
  expect(checkoutSelection("sema", undefined, "3")?.plan).toBe("3");
  expect(checkoutSelection("sema", offerId, "3")?.plan).toBe("1");
  expect(checkoutSelection("unknown", offerId, "3")).toBeNull();
});

it("requires explicit activation, the branded route, one month, the matching ID and live receiver", () => {
  configure({ priceId });
  const selected = () => belugaCheckoutOffer("live", "branded", "1", offerId);
  expect(selected()).toEqual({ ...tphMonthlyOffer(priceId), offerId });
  expect(belugaCheckoutOffer("test", "branded", "1", offerId)).toBeNull();
  expect(belugaCheckoutOffer("live", "sema", "1", offerId)).toBeNull();
  expect(belugaCheckoutOffer("live", "branded", "1")).toBeNull();
  expect(belugaCheckoutOffer("live", "branded", "3", offerId)).toBeNull();
  expect(belugaCheckoutOffer("live", "branded", "1", crypto.randomUUID())).toBeNull();
  configure({ priceId, states: ["DC", "KS"] });
  expect(selected()?.states).toEqual(["DC", "KS"]);
  vi.stubEnv("BELUGA_WEBHOOK_MODE", "test");
  expect(selected()).toBeNull();
  vi.stubEnv("BELUGA_WEBHOOK_MODE", "live");
  vi.stubEnv("BELUGA_CHECKOUT_CATALOG", "");
  expect(selected()).toBeNull();
});

it.each([
  { priceId: "foundayo-tablet-10" },
  { priceId, states: [] },
  { priceId, states: ["XX"] },
  { priceId, pharmacyId: "override" },
  { ...tphMonthlyOffer(priceId), med: "branded", pharmacyId: "override" },
  { ...tphMonthlyOffer(priceId), med: "branded", priceId: "foundayo-tablet-2.5" },
])("rejects invalid coverage and unverified overrides (%#)", (entry) => {
  configure(entry);
  expect(belugaCheckoutOffer("live", "branded", "1", offerId)).toBeNull();
});

it("never resolves production medicine IDs for staging, even with an inline entry", () => {
  configure({ priceId }, "test");
  expect(belugaCheckoutOffer("test", "branded", "1", offerId)).toBeNull();
  const entry = { ...tphMonthlyOffer(priceId), med: "branded" };
  configure(entry, "test");
  expect(belugaCheckoutOffer("test", "branded", "1", offerId)).toBeNull();
  vi.stubEnv(
    "BELUGA_CHECKOUT_CATALOG",
    JSON.stringify({
      mode: "test",
      offers: {
        sema: { "3": { pharmacyId: "sample", patientPreference: entry.patientPreference } },
      },
    }),
  );
  expect(belugaCheckoutOffer("test", "sema", "3")).toBeNull();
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
