import { z } from "zod";
import { isPlanId, type PlanId } from "@/features/catalog/monthly-plans";
import type { FunnelStep } from "./funnel-store";
import { isCheckoutMed, type CheckoutMed } from "@/features/catalog/checkout-med";
import { checkoutOfferSearch } from "@/features/checkout/checkout-offer";

export type AssessmentSearch = {
  step?: FunnelStep;
  product?: PlanId;
  program?: "monthly";
  track?: undefined;
  med?: CheckoutMed;
  order?: string;
  offer?: string;
};

// TanStack merges validated search with the incoming query. Mask every routing
// field before accepting one context, including for nested useSearch() calls.
const emptySearch = {
  step: undefined,
  product: undefined,
  program: undefined,
  track: undefined,
  med: undefined,
  order: undefined,
  offer: undefined,
} satisfies Required<Record<keyof AssessmentSearch, undefined>>;

export function assessmentSearch(search: Record<string, unknown>): AssessmentSearch {
  const out: AssessmentSearch = { ...emptySearch };
  if (search.product !== undefined) {
    if (isPlanId(search.product)) out.product = search.product;
    return out;
  }
  const step = Number(search.step);
  if (step === 2 || step === 3) out.step = step;

  if (search.program === "monthly") {
    out.program = "monthly";
    return out;
  }
  if (search.order !== undefined) {
    const order = z.string().uuid().safeParse(search.order);
    if (!order.success || search.offer !== undefined) return { ...emptySearch };
    out.order = order.data;
    if (isCheckoutMed(search.med)) out.med = search.med;
    return out;
  }
  if (search.med === "branded") {
    const { offer } = checkoutOfferSearch(search);
    if (offer) return { ...out, med: "branded", offer };
  }
  return { ...emptySearch };
}

export function assessmentStart(search: Record<string, unknown>): AssessmentSearch {
  const context = assessmentSearch(search);
  // A negative screen invalidates progress. Never carry a step, an arbitrary
  // return URL, or patient answers through the ineligibility page.
  return { ...context, step: undefined, product: undefined };
}
