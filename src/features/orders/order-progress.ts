import type { Tables } from "@/integrations/supabase/types";

export const ORDER_FILTERS = [
  ["all", "All statuses"],
  ["pending_payment", "Awaiting payment"],
  ["authorized", "Authorized"],
  ["paid", "Paid"],
  ["prescribed", "Prescribed"],
  ["order_processing", "Processing"],
  ["shipped", "Shipped"],
  ["delivered", "Delivered"],
  ["delivery_failed", "Delivery issue"],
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
  "payment_status,refund_status,refunded_amount_cents,refund_failed,intake_submitted,consultation_completed,prescription_written,cancellation_requested,visit_outcome,fulfillment_status,pharmacy_orders";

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

export type FulfillmentProgressData = Pick<
  Tables<"order_fulfillment_overviews">,
  "fulfillment_status" | "pharmacy_orders"
>;

export const fulfillmentStatuses = [
  "order_processing",
  "shipped",
  "delivered",
  "delivery_failed",
] as const;
export const isFulfillmentStatus = (status: string) =>
  fulfillmentStatuses.some((value) => value === status);

export const trackingStatuses = [
  "in_transit",
  "out_for_delivery",
  "delivered",
  "delivery_failed",
] as const;

export const trackingStatusLabels: Record<(typeof trackingStatuses)[number], string> = {
  in_transit: "In transit",
  out_for_delivery: "Out for delivery",
  delivered: "Delivered",
  delivery_failed: "Delivery issue",
};

export const orderMoney = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

export function orderStatusLabel(status: string) {
  return ORDER_FILTERS.find(([value]) => value === status)?.[1] ?? "Status unavailable";
}
