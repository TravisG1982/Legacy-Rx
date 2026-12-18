import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { expect, it } from "vitest";
import { monthlyPlans } from "@/features/catalog/monthly-plans";
import { checkoutOfferSearch } from "@/features/checkout/checkout-offer";
import { assessmentSearch, assessmentStart } from "./assessment-search";

const id = "1a894434-9321-4b5c-87c8-18de35f71fcd";

it.each(monthlyPlans)(
  "keeps $id separate from a previous checkout or assessment",
  ({ id: product }) => {
    expect(assessmentSearch({ product })).toEqual({ product });
    expect(assessmentSearch({ product, med: "sema", step: "3", program: "compounded" })).toEqual({
      product,
    });
    expect(assessmentSearch({ product, med: "branded", order: id })).toEqual({ product });
    expect(assessmentSearch({ product, med: "branded", offer: id })).toEqual({ product });
  },
);

it("opens the plan selector for a general entry or obsolete product URL", () => {
  expect(assessmentSearch({})).toEqual({});
  expect(assessmentSearch({ product: "wegovy-injection-1", step: 3 })).toEqual({});
  expect(assessmentSearch({ utm_campaign: "sale" })).toEqual({});
});

it("preserves explicit offers, paid order recovery and ignores inactive programs", () => {
  const checkout = { med: "branded", offer: id, step: 2 };
  expect(assessmentSearch(checkout)).toEqual(checkout);
  expect(assessmentSearch({ med: "branded", order: id })).toEqual({ med: "branded", order: id });
  expect(assessmentSearch({ track: "trt" })).toEqual({});
  expect(assessmentSearch({ program: "compounded", step: "2" })).toEqual({});
  expect(assessmentSearch({ med: "sema", order: id })).toEqual({ med: "sema", order: id });
});

function match(url: string) {
  const root = createRootRoute();
  const qualify = createRoute({
    getParentRoute: () => root,
    path: "qualify",
    validateSearch: assessmentSearch,
  });
  const declined = createRoute({
    getParentRoute: () => root,
    path: "not-eligible",
    validateSearch: assessmentStart,
  });
  const checkout = createRoute({
    getParentRoute: () => root,
    path: "checkout/$med",
    validateSearch: checkoutOfferSearch,
  });
  const router = createRouter({
    history: createMemoryHistory({ initialEntries: [url] }),
    routeTree: root.addChildren([qualify, declined, checkout]),
  });
  const route = router.matchRoutes(router.latestLocation, { throwOnError: true }).at(-1)!;
  expect(route.pathname).toBe(url.split("?")[0]);
  return route.search;
}

it.each([
  "med=branded",
  "med=branded&offer=broken",
  "offer=" + id,
  "med=branded&offer=" + id + "&order=" + id,
  "med=branded&offer=" + id + "&order=broken",
])("resets malformed or conflicting assessment links without resuming a step (%s)", (query) => {
  expect(match("/qualify?" + query + "&step=3")).toEqual({});
  expect(match("/not-eligible?" + query + "&step=3")).toEqual({});
});

it("masks invalid checkout IDs after TanStack merges the raw query", () => {
  expect(match("/checkout/branded?offer=broken").offer).toBeUndefined();
  expect(match("/checkout/branded?offer=" + id + "&offer=broken").offer).toBeUndefined();
  expect(match("/checkout/branded?offer=" + id.toUpperCase()).offer).toBe(id);
});

it.each([
  "step=3",
  "program=compounded",
  "track=trt",
  "med=branded&offer=" + id + "&step=3",
  "order=" + id,
  "program=monthly&step=3",
])("masks %s on actual TanStack card navigation", (suffix) => {
  const result = match("/qualify?product=wegovy-tablet&" + suffix);
  expect(result).toEqual({ product: "wegovy-tablet" });
});

it("drops untrusted preferences and preserves a legitimate screening stage", () => {
  expect(match("/qualify?product=bad&step=3")).toEqual({});
  const current = match("/qualify?program=monthly&step=2&offer=" + id + "&med=branded");
  expect(current).toEqual({ program: "monthly", step: 2 });
  expect(match("/qualify?med=branded&offer=" + id + "&step=3")).toEqual({
    med: "branded",
    offer: id,
    step: 3,
  });
});

it.each([
  ["program=compounded", {}],
  ["program=monthly", { program: "monthly" }],
  ["track=trt", {}],
  ["track=sh", {}],
  ["track=aa", {}],
  ["med=branded&order=" + id, { med: "branded", order: id }],
  ["med=branded&offer=" + id, { med: "branded", offer: id }],
] as const)("returns to the correct program after ineligibility (%s)", (query, expected) => {
  const negative = match("/not-eligible?" + query + "&step=3&next=untrusted");
  expect(assessmentStart(negative)).toEqual(expected);
  expect(assessmentStart(negative).step).toBeUndefined();
});

it.each([
  "track=trt&step=3",
  "track=sh&med=sildenafil&step=2",
  "med=nad&step=3",
  "med=trt_inj",
  "med=estradiol",
  "med=enclo",
  "med=tadalafil",
  "med=sema",
  "med=tirz&step=3",
  "med=sema&offer=" + id,
  "program=compounded&step=2",
  "step=3",
  "track=glp1",
])("routes obsolete %s to the monthly picker", (query) => {
  const search = match("/qualify?" + query);
  expect(search).toEqual({});
});
