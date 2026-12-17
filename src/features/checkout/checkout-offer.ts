import { z } from "zod";

export const checkoutOfferId = z
  .string()
  .uuid()
  .transform((value) => value.toLowerCase());
export const checkoutOfferSearch = z.object({ offer: checkoutOfferId.optional() });
export const checkoutAssessmentRequired = "Confirm your assessment details first.";
export const checkoutStateUnavailable = "This plan is unavailable in your state.";
