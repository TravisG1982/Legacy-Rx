import { orderProgressColumns } from "@/features/orders/order-progress";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { sameVerifiedEmail, verifiedAccountEmail } from "./account-access.server";

export async function loadAccountOrders(userId: string) {
  const email = await verifiedAccountEmail(userId);
  // Escape ILIKE wildcards so verified addresses containing underscores are matched literally.
  const emailPattern = email.replace(/[\\%_]/g, "\\$&");
  const { data, error } = await supabaseAdmin
    .from("order_fulfillment_overviews")
    .select(
      `id,environment,order_number,product_name,total,status,created_at,email,full_refund_requested,${orderProgressColumns}`,
    )
    .eq("user_id", userId)
    .ilike("email", emailPattern)
    .neq("environment", "stripe_test")
    .neq("status", "pending_payment")
    .order("created_at", { ascending: false })
    .limit(50);

  if (error) throw new Error("Could not load your orders.");
  const orders = (data ?? [])
    .filter((order) => sameVerifiedEmail(order.email, email))
    .map(({ id, environment, full_refund_requested, ...order }) => ({
      ...order,
      receiptOrderId:
        environment === "stripe_live" &&
        (order.payment_status === "paid" || order.payment_status === "refunded")
          ? id
          : null,
      intakeOrderId:
        environment === "stripe_live" &&
        order.status === "paid" &&
        order.payment_status === "paid" &&
        !full_refund_requested &&
        order.refund_status !== "pending" &&
        !order.cancellation_requested &&
        !order.intake_submitted &&
        !order.consultation_completed &&
        !order.prescription_written
          ? id
          : null,
    }));

  return { email, orders };
}
