import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { checkoutSelection } from "@/features/catalog/checkout-med";
import { monthlyPlans } from "@/features/catalog/monthly-plans";
import { readMonthlyListings } from "@/features/catalog/monthly-plans.server";
import { initialOffers, initialOffer } from "@/features/catalog/tph-monthly.server";
import { monthlyCheckout } from "@/features/assessment/monthly-checkout.server";
import { buildBelugaIntake, belugaVisitClient } from "@/integrations/beluga/beluga-api.server";
import {
  assessmentProgress,
  beginAssessment,
  clearAssessment,
  finishAssessment,
} from "@/features/assessment/assessment.server";
import {
  belugaCheckoutOffer,
  requireMonthlyCheckout,
  belugaCheckoutIntake,
} from "./beluga-checkout.server";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  getUser: vi.fn(),
  prices: vi.fn(),
  cookies: new Map<string, Record<string, unknown>>(),
}));
vi.mock("@tanstack/react-start/server", () => ({
  getRequest: () => ({ headers: { get: mocks.auth } }),
  setResponseHeader: vi.fn(),
  useSession: ({ name }: { name: string }) => ({
    get data() {
      return mocks.cookies.get(name) ?? {};
    },
    update: async (next: object) =>
      mocks.cookies.set(name, { ...mocks.cookies.get(name), ...next }),
    clear: async () => mocks.cookies.delete(name),
  }),
}));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    auth: { getUser: mocks.getUser },
    from: () => ({ select: () => ({ in: mocks.prices }) }),
  },
}));

// Independent expectations from the four successful Staging readbacks.
const cases = [
  [
    "wegovy-injection",
    "0.25",
    34900,
    "bs8rsoKxTrHBWDh2sefROWeRszT0Jz9k",
    "0.25 MG/0.5ML",
    "2",
    "28",
  ],
  ["wegovy-tablet", "1.5", 29900, "EtIlBoCawPi78hwtOV7Cgex0RkqpkUMu", "1.5 MG", "30", "30"],
  [
    "zepbound-injection",
    "2.5",
    44900,
    "QacIJY9NbfnYwuSXngKnHUGuRWRk7Q0D",
    "2.5 MG/0.6ML",
    "2.4",
    "28",
  ],
  ["foundayo-tablet", "0.8", 29900, "QDjNR2OLttJYFkVW5XkSEo3lTz8pqfdh", "0.8 MG", "30", "30"],
] as const;
const prices = cases.map(([id, mg, amount_cents]) => ({ id: id + "-" + mg, amount_cents }));
const contact = { firstName: "Sample", lastName: "Tester", state: "Florida", phone: "2025550101" };
const email = "qa@example.test";
const context = { mode: "test" as const, viewer: { email } };
beforeEach(() => {
  mocks.cookies.clear();
  mocks.auth.mockReturnValue("Bearer verified");
  mocks.getUser.mockResolvedValue({
    data: { user: { id: "qa", email, email_confirmed_at: "confirmed" } },
  });
  mocks.prices.mockResolvedValue({
    data: [...prices, { id: "wegovy-tablet-4", amount_cents: 30000 }],
    error: null,
  });
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_synthetic");
  vi.stubEnv("STRIPE_WEBHOOK_SECRET", "whsec_synthetic");
  vi.stubEnv("STRIPE_TEST_ALLOWED_EMAIL", email);
  vi.stubEnv("SESSION_SECRET", "local-only-authorization-test-32-characters");
  vi.stubEnv("BELUGA_STAGING_API_KEY", "synthetic");
  vi.stubEnv("BELUGA_WEBHOOK_ENABLED", "true");
  vi.stubEnv("BELUGA_WEBHOOK_MODE", "test");
  vi.stubEnv("BELUGA_WEBHOOK_SECRET", "synthetic-webhook-secret-for-tests");
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw new Error("Unexpected outbound request");
    }),
  );
  vi.stubEnv("STRIPE_LIVE_CHECKOUT_ENABLED", "false");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("publishes all strengths with four starting prices and keeps provider mappings private", async () => {
  const listings = await readMonthlyListings();
  expect(listings.map(({ rates }) => rates.length)).toEqual([6, 4, 6, 6]);
  expect(
    listings.map(({ id, rates }) => [
      id,
      rates
        .filter((rate) => rate.starting)
        .map(({ strength, amountCents }) => [strength, amountCents]),
    ]),
  ).toEqual(cases.map(([id, mg, amount]) => [id, [[mg + " mg", amount]]]));
  expect(listings[1].rates).toContainEqual(
    expect.objectContaining({ strength: "4 mg", amountCents: 30000, starting: false }),
  );
  expect(JSON.stringify(listings)).not.toMatch(/patientPreference|medId|offerId|pharmacyId/);
  expect(JSON.stringify(listings)).not.toMatch(/trt_inj|sildenafil|tadalafil|nad\+|fusehealth/i);
  expect(belugaCheckoutOffer("test", "sema", "3")).toBeNull();
});

it.each(cases)(
  "binds %s to its own price, assessment, saved order and Beluga request",
  async (product, mg, amount, medId, strength, quantity, daysSupply) => {
    const checkout = (await monthlyCheckout(product))!;
    const { offerId } = checkout;
    expect(checkout).toEqual({ offerId, mode: "test", email });
    expect(initialOffer(offerId)?.product).toBe(product);
    const data = { med: "branded" as const, plan: "1", email, offerId };
    expect(checkoutSelection(data.med, offerId)?.plan).toBe("1");
    await beginAssessment("glp1", email, "1990-01-01", contact, product, checkout);
    expect(await assessmentProgress("glp1", product, checkout)).toBe(2);
    await expect(requireMonthlyCheckout(context, data)).rejects.toThrow("assessment");
    await finishAssessment("glp1", product, checkout);
    expect(await assessmentProgress("glp1", product, checkout)).toBe(3);
    const approved = await requireMonthlyCheckout(context, data);
    expect(approved).toMatchObject({ pharmacyId: "271328", offerId, priceId: product + "-" + mg });
    expect(prices.find((p) => p.id === approved.priceId)?.amount_cents).toBe(amount);
    expect(approved.states).toContain("FL");
    const other = monthlyPlans.find((p) => p.id !== product)!.id;
    const changed = (await monthlyCheckout(other))!;
    expect(await assessmentProgress("glp1", other, changed)).toBe(1);
    await expect(finishAssessment("glp1", other, changed)).rejects.toThrow();
    await expect(
      requireMonthlyCheckout(context, { ...data, offerId: changed.offerId }),
    ).rejects.toThrow("assessment");
    await expect(requireMonthlyCheckout(context, { ...data, plan: "3" })).rejects.toThrow(
      "unavailable",
    );
    await expect(
      requireMonthlyCheckout(context, { ...data, email: "other@example.test" }),
    ).rejects.toThrow("email");
    const frozen = JSON.parse(JSON.stringify(approved));
    const intake = await belugaCheckoutIntake("test", "branded", "1", email, frozen);
    const masterId = "legacyrx_" + crypto.randomUUID();
    const payload = buildBelugaIntake(masterId, intake);
    expect(payload.pharmacyId).toBe("271328");
    expect(payload.formObj.patientPreference).toEqual([
      {
        medId,
        strength,
        quantity,
        refills: "0",
        daysSupply,
        name: expect.stringContaining(product.split("-")[0].replace(/^./, (c) => c.toUpperCase())),
      },
    ]);
    expect(JSON.stringify(payload)).not.toMatch(/priceId|offerId|amount_cents|checkout_offer/);
    expect(fetch).not.toHaveBeenCalled();
    vi.mocked(fetch).mockResolvedValueOnce(
      Response.json({
        status: 200,
        data: {
          masterId,
          formLink: "https://legacyrxweightlossstaging.belugahealth.com/?visit=" + masterId,
        },
      }),
    );
    expect(await belugaVisitClient("test").create(payload)).toMatchObject({ state: "created" });
    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      "https://api-staging.belugahealth.com/visit/createInitialIntake",
      expect.objectContaining({ body: JSON.stringify(payload), method: "POST" }),
    );
    await clearAssessment(true);
    await expect(requireMonthlyCheckout(context, data)).rejects.toThrow("assessment");
  },
);

it("never substitutes another strength when a price disappears during screening", async () => {
  const product = "wegovy-tablet";
  const checkout = (await monthlyCheckout(product))!;
  const begin = () => beginAssessment("glp1", email, "1990-01-01", contact, product, checkout);
  const onlyOther = { data: [{ id: "wegovy-tablet-4", amount_cents: 30100 }], error: null };
  mocks.prices.mockResolvedValueOnce(onlyOther);
  await expect(begin()).rejects.toThrow("unavailable");
  await begin();
  mocks.prices.mockResolvedValueOnce(onlyOther);
  await expect(finishAssessment("glp1", product, checkout)).rejects.toThrow("unavailable");
  expect(await assessmentProgress("glp1", product, checkout)).toBe(2);
});

it("prevents a public or different account assessment from unlocking Sandbox", async () => {
  const product = "wegovy-tablet";
  mocks.auth.mockReturnValueOnce(null);
  expect(await monthlyCheckout(product)).toBeNull();
  mocks.getUser.mockResolvedValueOnce({
    data: { user: { id: "other", email: "other@example.test", email_confirmed_at: "confirmed" } },
  });
  expect(await monthlyCheckout(product)).toBeNull();
  mocks.getUser.mockResolvedValueOnce({ data: { user: { id: "qa", email } } });
  await expect(monthlyCheckout(product)).rejects.toThrow("verified");
  await beginAssessment("glp1", email, "1990-01-01", contact, product);
  await finishAssessment("glp1", product);
  const { offerId } = (await monthlyCheckout(product))!;
  await expect(
    requireMonthlyCheckout(context, { med: "branded", plan: "1", email, offerId }),
  ).rejects.toThrow();
});

it("fails closed on a substituted offer, including when both tablets have the same price", async () => {
  const product = "wegovy-tablet";
  const wrong = (await monthlyCheckout("foundayo-tablet"))!;
  await expect(
    beginAssessment("glp1", email, "1990-01-01", contact, product, wrong),
  ).rejects.toThrow("selected plan");
  expect(initialOffer(crypto.randomUUID())).toBeUndefined();
  expect(initialOffers.map((o) => o.product)).toEqual(monthlyPlans.map((o) => o.id));
});

it("keeps the public list independent of Stripe and reads new admin prices", async () => {
  vi.stubEnv("STRIPE_SECRET_KEY", "");
  mocks.prices.mockResolvedValueOnce({
    data: [{ id: "wegovy-tablet-1.5", amount_cents: 32100 }],
    error: null,
  });
  const listing = await readMonthlyListings();
  expect(listing.map((l) => l.rates.find((rate) => rate.starting)?.amountCents)).toEqual([
    null,
    32100,
    null,
    null,
  ]);
  expect(await monthlyCheckout("wegovy-tablet")).toBeNull();
});

it("never carries a test assessment across cutover or starts live checkout just because keys change", async () => {
  const product = "wegovy-tablet";
  const sandbox = (await monthlyCheckout(product))!;
  const data = { med: "branded" as const, plan: "1", email, offerId: sandbox.offerId };
  await beginAssessment("glp1", email, "1990-01-01", contact, product, sandbox);
  await finishAssessment("glp1", product, sandbox);
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_live_synthetic");
  vi.stubEnv("BELUGA_PRODUCTION_API_KEY", "synthetic");
  vi.stubEnv("BELUGA_WEBHOOK_MODE", "live");
  expect(await monthlyCheckout(product)).toBeNull();
  vi.stubEnv("STRIPE_LIVE_CHECKOUT_ENABLED", "true");
  mocks.auth.mockReturnValue(null);
  const live = (await monthlyCheckout(product))!;
  expect(live).toMatchObject({ mode: "live", offerId: sandbox.offerId });
  expect(await assessmentProgress("glp1", product, live)).toBe(1);
  await expect(requireMonthlyCheckout({ mode: "live", viewer: null }, data)).rejects.toThrow(
    "assessment",
  );
  await beginAssessment("glp1", email, "1990-01-01", contact, product, live);
  await finishAssessment("glp1", product, live);
  expect(await requireMonthlyCheckout({ mode: "live", viewer: null }, data)).toMatchObject({
    priceId: "wegovy-tablet-1.5",
    pharmacyId: "271328",
  });
  expect(fetch).not.toHaveBeenCalled();
});
