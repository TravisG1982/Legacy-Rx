import type { Tables } from "@/integrations/supabase/types";
import type { BelugaVisitData } from "./beluga-api.server";

// These states identify possible sync visits, not eligibility for every offer.
export const syncVisitStates = ["WV", "KS", "NM", "LA", "MS"] as const;

export type BookingVisit = Pick<
  Tables<"beluga_visits">,
  "master_id" | "environment" | "booking_requirement"
>;
export type BookingStatus = "available" | "scheduled" | "cancelled" | "unverified" | "missing_link";

export function bookingRequirement(
  state: string,
  confirmedStates?: readonly string[],
): BookingVisit["booking_requirement"] {
  if (confirmedStates) return confirmedStates.includes(state) ? "required" : null;
  return syncVisitStates.some((code) => code === state) ? "check" : null;
}

export function bookingStatusForVisit(
  visit: BookingVisit,
  data?: BelugaVisitData | null,
): BookingStatus | null {
  if (!visit.booking_requirement || data?.formStatus === "closed") return null;
  if (data?.formStatus !== "open") return "unverified";
  if (data.booking === "scheduled" || data.booking === "cancelled") return data.booking;
  if (data.booking !== "not_booked") return "unverified";
  return visit.booking_requirement === "required" ? "available" : "missing_link";
}
