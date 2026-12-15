import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { stripeWebhookConnection, verifyStripeEvent } from "./stripe-checkout-config.server";
import { CHECKOUT_FLOW, isOrderSession } from "./stripe-order-checkout.server";
import { saveStripeOrderRefund } from "./stripe-order-refunds.server";

const OPAQUE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function isOpaqueId(value: unknown): value is string {
  return typeof value === "string" && OPAQUE_ID.test(value);
}

export async function receiveStripeWebhook(request: Request) {
  const connection = stripeWebhookConnection();
  if (!connection) return new Response("Not found", { status: 404 });
  const { stripe, webhookSecret, mode } = connection;
  const event = await verifyStripeEvent(request, stripe, webhookSecret);
  if (!event) return new Response("Invalid signature", { status: 400 });
  // LegacyRX destinations listen to their own Stripe account.
  if (event.livemode !== (mode === "live") || event.account) {
    return new Response("Invalid Stripe environment", { status: 400 });
  }

  const object = event.data.object;
  if (!("metadata" in object) || object.metadata?.["flow"] !== CHECKOUT_FLOW) {
    return Response.json({ received: true, ignored: true });
  }
  try {
    if (event.type === "checkout.session.completed" || event.type === "checkout.session.expired") {
      const session = event.data.object;
      if (event.type === "checkout.session.completed" && session.payment_status !== "paid") {
        return Response.json({ received: true, ignored: true });
      }
      const orderId = session.client_reference_id;
      const paymentId =
        typeof session.payment_intent === "string"
          ? session.payment_intent
          : session.payment_intent?.id;
      if (
        !isOrderSession(session, mode) ||
        !isOpaqueId(orderId) ||
        session.amount_total === null ||
        (event.type === "checkout.session.completed" && !paymentId)
      ) {
        return new Response("Invalid Stripe checkout", { status: 400 });
      }
      const { data, error } = await supabaseAdmin.rpc("apply_stripe_order_checkout_event", {
        p_event_id: event.id,
        p_event_type: event.type,
        p_mode: mode,
        p_account_id: await connection.accountId(),
        p_order_id: orderId,
        p_session_id: session.id,
        p_payment_intent_id: paymentId ?? null,
        p_amount_cents: session.amount_total,
        p_currency: "usd",
      });
      if (error) throw new Error("Could not update the order payment.");
      return Response.json({ received: true, result: data });
    }

    if (
      event.type === "refund.created" ||
      event.type === "refund.updated" ||
      event.type === "refund.failed"
    ) {
      const orderId = event.data.object.metadata?.["order_id"];
      if (!isOpaqueId(orderId)) return new Response("Invalid Stripe refund", { status: 400 });
      const accountId = await connection.accountId();
      // Delivery order is unspecified. Fetch the current refund before recording its outcome.
      const refund = await stripe.refunds.retrieve(event.data.object.id);
      await saveStripeOrderRefund({ stripe, mode, accountId }, orderId, refund);
      return Response.json({ received: true, result: "applied" });
    }
    return Response.json({ received: true, ignored: true });
  } catch {
    console.error("Stripe webhook could not be recorded", {
      eventId: event.id,
      type: event.type,
      mode,
    });
    return new Response("Payment update unavailable", { status: 503 });
  }
}
