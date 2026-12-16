import type { Tables } from "@/integrations/supabase/types";

export const ORDER_FILTERS = [
  ["all", "All statuses"],
  ["pending_payment", "Awaiting payment"],
  ["paid", "Paid"],
  ["prescribed", "Prescribed"],
  ["order_processing", "Processing"],
  ["shipped", "Shipped"],
  ["delivered", "Delivered"],
  ["rejected", "Not approved"],
  ["cancelled", "Canceled"],
  ["refunded", "Refunded"],
  ["abandoned", "Abandoned"],
  ["payment_failed", "Payment failed"],
  ["order_error", "Needs review"],
] as const;

export const ADMIN_ORDER_FILTERS = [
  ...ORDER_FILTERS,
  ["paid_intake_unconfirmed", "Paid, intake not confirmed"],
] as const;

export const orderProgressColumns =
  "payment_status,refund_status,refunded_amount_cents,refund_failed,intake_submitted,consultation_completed,prescription_written,cancellation_requested,visit_outcome";

export type OrderProgressData = Pick<
  Tables<"order_overviews">,
  | "payment_status"
  | "refund_status"
  | "refunded_amount_cents"
  | "refund_failed"
  | "intake_submitted"
  | "consultation_completed"
  | "prescription_written"
  | "cancellation_requested"
  | "visit_outcome"
>;

export const orderMoney = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

export function orderStatusLabel(status: string) {
  return ORDER_FILTERS.find(([value]) => value === status)?.[1] ?? "Status unavailable";
}
