import {
  bookingStatusForVisit,
  type BookingVisit,
} from "@/integrations/beluga/beluga-booking.server";
import { hostedBelugaBookingLink } from "@/integrations/beluga/beluga-links.server";
import { belugaApiConfigured, belugaVisitClient } from "@/integrations/beluga/beluga-api.server";
import {
  belugaMasterIdForReference,
  type BelugaEnvironment,
} from "@/integrations/beluga/beluga-webhook.server";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { Tables } from "@/integrations/supabase/types";

type Order = Pick<
  Tables<"order_overviews">,
  | "status"
  | "payment_status"
  | "refund_status"
  | "full_refund_requested"
  | "cancellation_requested"
  | "consultation_completed"
  | "prescription_written"
>;

// Submission retires the questionnaire but patients may still need to book.
export function consultationOpen(order: Order) {
  return (
    order.status === "paid" &&
    order.payment_status === "paid" &&
    !order.full_refund_requested &&
    order.refund_status !== "pending" &&
    !order.cancellation_requested &&
    !order.consultation_completed &&
    !order.prescription_written
  );
}

// Callers supply only orders belonging to the verified viewer. Keep the URLs
// on the server until the patient explicitly opens one of them.
export async function loadBookingVisits(orderIds: string[], environment: BelugaEnvironment) {
  const visits = new Map<string, BookingVisit>();
  if (!orderIds.length) return visits;
  const { data, error } = await supabaseAdmin
    .from("beluga_visits")
    .select("order_id,master_id,environment,booking_requirement")
    .eq("environment", environment)
    .in("creation_status", ["created", "uncertain"])
    .in("order_id", orderIds);
  // A temporary failure must not hide the rest of the patient's orders
  // or grant access to a link that could not be checked.
  if (error) return visits;
  for (const row of data ?? []) {
    const { order_id, master_id } = row;
    if (
      order_id &&
      row.environment === environment &&
      master_id === belugaMasterIdForReference(order_id) &&
      row.booking_requirement
    ) {
      visits.set(order_id, row);
    }
  }
  return visits;
}

export async function checkBooking(orderId: string, environment: BelugaEnvironment) {
  const visits = await loadBookingVisits([orderId], environment);
  const visit = visits.get(orderId);
  if (!visit || !belugaApiConfigured(environment)) return null;
  const data = await belugaVisitClient(environment)
    .read(visit.master_id)
    .catch(() => null);
  const status = bookingStatusForVisit(visit, data);
  if (status === "scheduled") return { state: status };
  // BOOKING_CANCELLED releases a slot. The visit must still be open and paid.
  if (status !== "available" && status !== "cancelled") return null;
  return { state: "ready" as const, url: hostedBelugaBookingLink(environment, visit.master_id) };
}
