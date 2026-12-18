import {
  QueryClient,
  QueryClientProvider,
  QueryObserver,
  onlineManager,
} from "@tanstack/react-query";
import { monthlyPlansKey, currentListings } from "./use-monthly-plans";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { monthlyListings as buildListings } from "./monthly-plans.server";
import { tphMonthlyPriceIds, tphMonthlyOffer } from "./tph-monthly.server";
import { MonthlyCatalog, MonthlyRates, PlanContents } from "./MonthlyCatalog";
import { formatMonthlyPrice } from "./branded-pricing";
import { availableRate, isPlanId, monthlyPlans } from "./monthly-plans";
import {
  availabilityMessage,
  clearPlanSelection,
  createPlanSessionHandler,
  guestCheckoutEmail,
  rememberCheckoutEmail,
  preferenceRevision,
  subscribeToReset,
  rememberPreference,
  savedPreference,
} from "@/features/assessment/plan-preference";
import { allowedAuthReturn } from "@/features/auth/auth-return";
import { checkoutSelection } from "./checkout-med";
import { weightLossMeta, weightLossQuestions } from "./weight-loss-content";

const tablet = "wegovy-tablet-4";
const injection = "wegovy-injection-1";
const rows = [
  { id: tablet, amount_cents: 36227 },
  { id: injection, amount_cents: 49900 },
];

// Exercise the complete 22-strength renderer separately from the four enabled first orders.
function monthlyListings(prices: typeof rows, enabled?: ReadonlyMap<string, readonly string[]>) {
  return buildListings(
    prices,
    tphMonthlyPriceIds.map((priceId) => ({
      priceId,
      states: enabled ? (enabled.get(priceId) ?? []) : tphMonthlyOffer(priceId)!.states,
    })),
  );
}

function setupStorage() {
  const data = new Map<string, string>();
  vi.stubGlobal("sessionStorage", {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
    removeItem: (key: string) => data.delete(key),
  });
  return data;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

it("ignores saved programs and their contact details during guest checkout", () => {
  const data = setupStorage();
  for (const med of ["sema", "tirz", "trt_inj", "nad", "tadalafil"]) {
    data.set(
      "legacyrx-funnel",
      JSON.stringify({ med, plan: "3", contact: { email: "previous@example.test" } }),
    );
    expect(savedPreference()).toBeUndefined();
    expect(guestCheckoutEmail()).toBeUndefined();
  }
  rememberCheckoutEmail("guest@example.test");
  expect(guestCheckoutEmail()).toBe("guest@example.test");
  createPlanSessionHandler(() => {})("SIGNED_OUT", null);
  expect(guestCheckoutEmail()).toBeUndefined();
});

it("uses only verified IDs and publishes neither unrelated products nor provider data", () => {
  const publicPlans = monthlyListings([...rows, { id: "wegovy-tablet-666", amount_cents: 12345 }]);
  const visible = publicPlans.flatMap((plan) => plan.rates.filter((rate) => availableRate(rate)));
  expect(visible).toHaveLength(2);
  expect(visible.map((r) => r.amountCents)).toEqual([49900, 36227]);
  expect(Object.keys(visible[0]).sort()).toEqual(["amountCents", "states", "strength"]);
  expect(JSON.stringify(publicPlans)).not.toMatch(
    /666 mg|medId|pharmacyId|offerId|patientPreference|version/,
  );
  expect(formatMonthlyPrice(36210)).toBe("$362.10");
  expect(formatMonthlyPrice(36227)).toBe("$362.27");
  expect(formatMonthlyPrice(49900)).toBe("$499");
});

it("never substitutes other strengths, compounded or default prices for missing or invalid rows", () => {
  const [injections, tablets, zepbound] = monthlyListings([
    ...rows,
    { id: "wegovy-tablet-9", amount_cents: 4899 },
  ]);
  expect(tablets.rates.map((rate) => rate.amountCents)).toEqual([null, 36227, null, null]);
  expect(injections.rates.filter((r) => r.amountCents !== null)).toHaveLength(1);
  expect(availabilityMessage(zepbound, "FL")).toContain("currently unavailable");
  expect(availabilityMessage(undefined, "KS")).toContain("currently unavailable");
  const markup = renderToStaticMarkup(<MonthlyRates rates={tablets.rates} loading={false} />);
  expect(markup.match(/Unavailable/g)).toHaveLength(3);
  expect(markup).toContain("$362.27");
  expect(markup).not.toMatch(/499|168.90|48.99/);
});

it("limits each strength to its enabled states even when the same form has wider coverage", () => {
  const [disabled, plan] = monthlyListings(
    [...rows, { id: "wegovy-tablet-9", amount_cents: 44900 }],
    new Map([
      [tablet, ["DC"]],
      ["wegovy-tablet-9", ["FL"]],
    ]),
  );
  expect(availabilityMessage(disabled, "DC")).toContain("currently unavailable");
  expect(availabilityMessage(plan, "")).toContain("Select your state");
  expect(availabilityMessage(plan, "KS")).toContain("unavailable in your state");
  expect(availabilityMessage(plan, "DC")).toContain("covers your state");
  const markup = renderToStaticMarkup(
    <MonthlyRates rates={plan.rates} state="DC" loading={false} />,
  );
  expect(markup).toContain("$362.27");
  expect(markup).not.toContain("$449");
  expect(
    monthlyListings(rows, new Map())
      .flatMap((item) => item.rates)
      .every((r) => r.amountCents === null),
  ).toBe(true);
});

it("shows a loading state without stale prices and discloses the included fee", () => {
  const markup = renderToStaticMarkup(
    <MonthlyRates rates={monthlyListings(rows)[1].rates} loading />,
  );
  expect(markup).toContain("Loading monthly prices");
  expect(markup).not.toContain("$362.27");
  const contents = renderToStaticMarkup(<PlanContents />);
  for (const part of [
    "$49 online consultation",
    "medication if approved",
    "prescription management",
    "pharmacy fulfillment",
    "standard shipping",
    "customer support",
    "no additional mandatory fees",
  ])
    expect(contents).toContain(part);
  expect(JSON.stringify([weightLossMeta("Weight Loss"), weightLossQuestions])).not.toMatch(
    /flat pricing|free consultation|charged.*shipped|168\.90/i,
  );
});

it.each(monthlyPlans)(
  "restores the $id form across sign-in without selecting a dose or starting checkout",
  ({ id }) => {
    const data = setupStorage();
    expect(savedPreference()).toBeUndefined();
    rememberPreference(id);
    expect(allowedAuthReturn("/qualify")).toBe("/qualify");
    expect(savedPreference()).toBe(id);
    expect(checkoutSelection(id, undefined)).toBeNull();
    expect([...data.values()]).toEqual([id]);
    rememberPreference(null);
    expect(savedPreference()).toBeUndefined();
  },
);
it("rejects dose-specific, invalid and inaccessible saved preferences", () => {
  expect(isPlanId(tablet)).toBe(false);
  expect(isPlanId("sema")).toBe(false);
  expect(allowedAuthReturn("/qualify?offer=unsafe")).toBe("/account");
  vi.stubGlobal("sessionStorage", { getItem: () => injection });
  expect(savedPreference()).toBeUndefined();
  vi.stubGlobal("sessionStorage", undefined);
  expect(() => rememberPreference("wegovy-tablet")).not.toThrow();
  expect(savedPreference()).toBeUndefined();
});

it("keeps disabled plans inactive and offers a retry if the price request fails", async () => {
  // Render settled snapshots. The observer test below covers a running request.
  const client = new QueryClient({ defaultOptions: { queries: { refetchOnMount: false } } });
  const renderCatalog = () =>
    renderToStaticMarkup(
      <QueryClientProvider client={client}>
        <MonthlyCatalog />
      </QueryClientProvider>,
    );
  client.setQueryData(monthlyPlansKey, monthlyListings([]));
  const disabled = renderCatalog();
  expect(disabled.match(/<button[^>]* disabled/g)).toHaveLength(4);
  expect(disabled).not.toContain("/qualify");
  client.setQueryData(monthlyPlansKey, monthlyListings(rows));
  await expect(
    client.fetchQuery({
      queryKey: monthlyPlansKey,
      queryFn: async () => {
        throw new Error("offline");
      },
      retry: false,
    }),
  ).rejects.toThrow("offline");
  expect(
    currentListings(
      client.getQueryState<ReturnType<typeof monthlyListings>>(monthlyPlansKey)!,
      true,
    ),
  ).toEqual({ status: "failed" });
  const failed = renderCatalog();
  expect(failed.match(/Prices unavailable/g)).toHaveLength(4);
  expect(failed).toContain("Try again for Wegovy Tablet");
  expect(failed).not.toContain("$362.27");
  expect(failed).not.toContain("/qualify");
  client.clear();
});

it("does not confirm cached prices while checking new coverage, paused or offline", async () => {
  const client = new QueryClient();
  const cached = monthlyListings(rows);
  const fresh = monthlyListings(rows, new Map([[tablet, ["KS"]]]));
  client.setQueryData(monthlyPlansKey, cached);
  const observer = new QueryObserver(client, {
    queryKey: monthlyPlansKey,
    queryFn: async () => fresh,
    staleTime: 0,
  });
  const stop = observer.subscribe(() => {});
  try {
    const fetching = observer.getCurrentResult();
    expect(fetching.data).toEqual(cached);
    expect(fetching.isPending).toBe(false);
    expect(currentListings(fetching, true)).toEqual({ status: "checking" });
    const done = await observer.refetch();
    expect(availabilityMessage(currentListings(done, true).listings?.[1], "FL")).toContain(
      "unavailable",
    );
    expect(currentListings(done, false)).toEqual({ status: "offline" });
    onlineManager.setOnline(false);
    void observer.refetch();
    const paused = observer.getCurrentResult();
    expect(paused.isPaused).toBe(true);
    expect(currentListings(paused, true)).toEqual({ status: "offline" });
  } finally {
    stop();
    client.clear();
    onlineManager.setOnline(true);
  }
});

it("resets active subscribers, removes the preference and never persists an invalid query", () => {
  const saved = setupStorage();
  rememberPreference("bad" as never);
  expect(saved.size).toBe(0);
  rememberPreference("wegovy-tablet");
  const before = preferenceRevision();
  const notify = vi.fn();
  const stop = subscribeToReset(notify);
  clearPlanSelection();
  stop();
  expect(notify).toHaveBeenCalledOnce();
  expect(preferenceRevision()).toBeGreaterThan(before);
  expect(savedPreference()).toBeUndefined();
});

it("preserves a guest selection through login and refresh but clears it on account change or logout", () => {
  setupStorage();
  const clear = vi.fn();
  const auth = createPlanSessionHandler(clear);
  const userA = { user: { id: "one" } };
  auth("INITIAL_SESSION", null);
  rememberPreference("wegovy-tablet");
  auth("SIGNED_IN", userA);
  auth("TOKEN_REFRESHED", userA);
  expect(savedPreference()).toBe("wegovy-tablet");
  expect(clear).not.toHaveBeenCalled();
  auth("SIGNED_IN", { user: { id: "two" } });
  expect(savedPreference()).toBeUndefined();
  rememberPreference("foundayo-tablet");
  auth("SIGNED_OUT", null);
  expect(savedPreference()).toBeUndefined();
  expect(clear).toHaveBeenCalledTimes(2);
});
