import { z } from "zod";

export const checkoutOfferId = z
  .string()
  .uuid()
  .transform((value) => value.toLowerCase());

// Discard malformed links without weakening the required ID on checkout requests.
export function checkoutOfferSearch(search: Record<string, unknown>): { offer?: string } {
  const offer = checkoutOfferId.safeParse(search.offer);
  return { offer: offer.success ? offer.data : undefined };
}

export const checkoutAssessmentRequired = "Confirm your assessment details first.";
export const checkoutStateUnavailable = "This plan is unavailable in your state.";
