import type { Tables } from "@/integrations/supabase/types";
import type { BelugaVisitData } from "./beluga-api.server";

const allInitialStates = ["WV", "KS", "NM"] as const;
export const initialWeightLossSyncStates = [...allInitialStates, "LA", "MS"] as const;

// Beluga applies the rule to the visit, independently of medication and dose.
export function requiresSyncVisit(
  state: string,
  visit: { stage: "initial"; visitType: string } | { stage: "followup" },
) {
  if (visit.stage === "followup") return false;
  const states = visit.visitType === "weightloss" ? initialWeightLossSyncStates : allInitialStates;
  return states.some((code) => code === state);
}

export type BookingVisit = Pick<
  Tables<"beluga_visits">,
  "master_id" | "environment" | "booking_requirement"
>;
export type BookingStatus = "available" | "scheduled" | "cancelled" | "unverified" | "missing_link";

export function bookingStatusForVisit(
  visit: BookingVisit,
  data?: BelugaVisitData | null,
): BookingStatus | null {
  if (!visit.booking_requirement || data?.formStatus === "closed" || data?.syncRequired === false)
    return null;
  if (data?.formStatus !== "open") return "unverified";
  if (data.booking === "scheduled" || data.booking === "cancelled") return data.booking;
  if (data.booking !== "not_booked") return "unverified";
  // Earlier visits can have only a "check" hint. Require a matching Visit data
  // response confirming the visit type and state before recovering their link.
  return visit.booking_requirement === "required" || data.syncRequired
    ? "available"
    : "missing_link";
}
