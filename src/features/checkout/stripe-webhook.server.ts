import type Stripe from "stripe";
import { fundsState } from "./stripe-funds.server";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import {
  stripeWebhookConnection,
  verifyStripeEvent,
  type StripeMode,
} from "./stripe-checkout-config.server";
import { CHECKOUT_FLOW, isOrderSession } from "./stripe-order-checkout.server";
import { saveStripeOrderRefund } from "./stripe-order-refunds.server";

const OPAQUE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function isOpaqueId(value: unknown): value is string {
  return typeof value === "string" && OPAQUE_ID.test(value);
}

function paymentIntentId(session: Stripe.Checkout.Session) {
  const intent = session.payment_intent;
  return typeof intent === "string" ? intent : intent?.id;
}

// The signed snapshot can predate capture. A lagging or inconsistent read
// must allow Stripe to retry instead of losing a payment or granting intake.
async function confirmLateCapture(
  stripe: Stripe,
  mode: StripeMode,
  session: Stripe.Checkout.Session,
) {
  const current = await stripe.checkout.sessions.retrieve(session.id);
  if (
    !isOrderSession(current, mode) ||
    current.id !== session.id ||
    current.status !== "complete" ||
    current.payment_status !== "paid" ||
    current.client_reference_id !== session.client_reference_id ||
    current.amount_total !== session.amount_total ||
    paymentIntentId(current) !== paymentIntentId(session)
  ) {
    throw new Error("Could not confirm the captured checkout session.");
  }
}

async function recordCheckoutEvent(
  connection: NonNullable<ReturnType<typeof stripeWebhookConnection>>,
  event: Stripe.CheckoutSessionCompletedEvent | Stripe.CheckoutSessionExpiredEvent,
) {
  const { stripe, mode } = connection;
  const session = event.data.object;
  const orderId = session.client_reference_id;
  const paymentId = paymentIntentId(session);
  if (
    !isOrderSession(session, mode) ||
    !isOpaqueId(orderId) ||
    session.amount_total === null ||
    (event.type === "checkout.session.completed" &&
      (!paymentId || (session.payment_status !== "paid" && session.payment_status !== "unpaid")))
  ) {
    return new Response("Invalid Stripe checkout", { status: 400 });
  }
  const accountId = await connection.accountId();
  if (event.type === "checkout.session.completed" && paymentId) {
    const intent = await stripe.paymentIntents.retrieve(paymentId, {
      expand: ["latest_charge"],
    });
    const funds = fundsState(intent, mode, paymentId, session.amount_total, "checkout");
    if (funds === "authorized") {
      const { data, error } = await supabaseAdmin.rpc("record_checkout_authorization", {
        p_order_id: orderId,
        p_mode: mode,
        p_account_id: accountId,
        p_session_id: session.id,
        p_intent: paymentId,
        p_amount: session.amount_total,
        p_event_id: event.id,
      });
      if (error) throw new Error("Authorization could not be recorded.");
      return Response.json({ received: true, result: data });
    }
    if (funds === "released") return Response.json({ received: true, ignored: true });
    if (funds !== "paid") {
      // An already processed event can be replayed after a refund or dispute.
      const { data, error } = await supabaseAdmin
        .from("stripe_order_checkout_events")
        .select("event_id")
        .match({
          stripe_account_id: accountId,
          event_id: event.id,
          order_id: orderId,
          event_type: event.type,
        })
        .maybeSingle();
      if (error || !data) throw new Error("Could not verify capture.");
      return Response.json({ received: true, result: "duplicate" });
    }
    if (session.payment_status === "unpaid") await confirmLateCapture(stripe, mode, session);
  }
  const { data, error } = await supabaseAdmin.rpc("apply_stripe_order_checkout_event", {
    p_event_id: event.id,
    p_event_type: event.type,
    p_mode: mode,
    p_account_id: accountId,
    p_order_id: orderId,
    p_session_id: session.id,
    p_payment_intent_id: paymentId ?? null,
    p_amount_cents: session.amount_total,
    p_currency: "usd",
  });
  if (error) throw new Error("Could not update the order payment.");
  return Response.json({ received: true, result: data });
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
      return await recordCheckoutEvent(connection, event);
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
