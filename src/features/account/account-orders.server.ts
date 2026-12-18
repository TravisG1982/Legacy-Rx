import { orderProgressColumns } from "@/features/orders/order-progress";
import {
  consultationOpen,
  loadBookingVisits,
} from "@/features/checkout/consultation-booking.server";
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
    // Only an existing LegacyRX checkout can be resumed. Never expose pending Fuse leads.
    .or("status.neq.pending_payment,and(environment.eq.stripe_live,payment_status.eq.pending)")
    .order("created_at", { ascending: false })
    .limit(50);

  if (error) throw new Error("Could not load your orders.");
  const owned = (data ?? []).filter((order) => sameVerifiedEmail(order.email, email));
  const active = owned.filter(
    (order) => order.environment === "stripe_live" && consultationOpen(order),
  );
  const activeIds = new Set(active.map((order) => order.id));
  const bookings = await loadBookingVisits([...activeIds], "live");
  const orders = owned.map(({ id, environment, full_refund_requested, ...order }) => {
    const live = environment === "stripe_live";
    const receipt =
      live && (order.payment_status === "paid" || order.payment_status === "refunded");
    const canResume = order.status === "pending_payment" && order.payment_status === "pending";
    const hasCheckout =
      receipt ||
      (live &&
        (canResume ||
          order.payment_status === "authorized" ||
          order.payment_status === "released"));
    return {
      ...order,
      checkoutOrderId: hasCheckout ? id : null,
      receiptOrderId: receipt ? id : null,
      intakeOrderId: activeIds.has(id) && !order.intake_submitted ? id : null,
      bookingOrderId: bookings.has(id) ? id : null,
    };
  });
  return { email, orders };
}
