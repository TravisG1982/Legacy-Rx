import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { BelugaEnvironment } from "@/integrations/beluga/beluga-webhook.server";
import { stripeWebhookConnection } from "./stripe-checkout-config.server";
import { refundStripeOrder } from "./stripe-order-refunds.server";

/** Full-refund prototype for isolated tests. Keep it disconnected until the amount policy is approved and verified. */
export async function refundReferredBelugaVisit(masterId: string, environment: BelugaEnvironment) {
  const { data: visit, error: visitError } = await supabaseAdmin
    .from("beluga_visits")
    .select("order_id,creation_status")
    .eq("master_id", masterId)
    .eq("environment", environment)
    .maybeSingle();
  if (visitError || !visit) throw new Error("The Beluga visit is unavailable.");
  if (!visit.order_id || visit.creation_status === "failed") return;
  if (visit.creation_status !== "created") throw new Error("The Beluga visit is unconfirmed.");

  const { data: payment, error: paymentError } = await supabaseAdmin
    .from("stripe_order_checkout")
    .select("payment_status,refund_status")
    .eq("order_id", visit.order_id)
    .eq("payment_mode", environment)
    .maybeSingle();
  if (paymentError) throw new Error("The Stripe payment is unavailable.");
  if (!payment || payment.payment_status === "expired" || payment.payment_status === "refunded")
    return;
  if (payment.payment_status !== "paid") throw new Error("The Stripe payment is unconfirmed.");
  if (payment.refund_status === "failed") return;

  // Delivery order is unspecified. Contradictory prescription evidence needs review.
  const { data: prescriptionEvents, error: prescriptionError } = await supabaseAdmin
    .from("beluga_webhook_events")
    .select("id")
    .eq("master_id", masterId)
    .eq("environment", environment)
    .or("event.eq.RX_WRITTEN,and(event.eq.CONSULT_CONCLUDED,payload->>visitOutcome.eq.prescribed)")
    .limit(1);
  if (prescriptionError) throw new Error("The Beluga outcome is unavailable.");
  if (prescriptionEvents.length) return;

  const connection = stripeWebhookConnection();
  if (!connection || connection.mode !== environment)
    throw new Error("Stripe is unavailable for the Beluga environment.");
  const { stripe, mode } = connection;
  await refundStripeOrder(
    { stripe, mode, accountId: await connection.accountId() },
    visit.order_id,
  );
}
