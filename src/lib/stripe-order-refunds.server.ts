import type Stripe from "stripe";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import {
  CHECKOUT_FLOW,
  STRIPE_WRITE_RETRY_MS,
  loadStripeOrderPayment,
  type StripePaymentAccount,
  type StripeOrderPayment,
} from "./stripe-order-checkout.server";

export async function saveStripeOrderRefund(
  account: StripePaymentAccount,
  orderId: string,
  refund: Stripe.Refund,
) {
  const paymentId =
    typeof refund.payment_intent === "string" ? refund.payment_intent : refund.payment_intent?.id;
  if (
    !paymentId ||
    refund.metadata?.["flow"] !== CHECKOUT_FLOW ||
    refund.metadata?.["order_id"] !== orderId
  ) {
    throw new Error("Stripe refund does not match the order.");
  }
  const status =
    refund.status === "succeeded"
      ? "succeeded"
      : refund.status === "failed" || refund.status === "canceled"
        ? "failed"
        : "pending";
  const { error } = await supabaseAdmin.rpc("save_stripe_order_refund", {
    p_order_id: orderId,
    p_account_id: account.accountId,
    p_mode: account.mode,
    p_payment_intent_id: paymentId,
    p_amount_cents: refund.amount,
    p_currency: refund.currency,
    p_refund_id: refund.id,
    p_refund_status: status,
  });
  if (error) throw new Error("Could not save the Stripe refund.");
}

/** The caller authorizes the refund. This operation only accepts the order's confirmed full payment. */
export async function refundStripeOrder(
  account: StripePaymentAccount,
  authorizedPayment: StripeOrderPayment,
) {
  const { stripe, accountId, mode } = account;
  const orderId = authorizedPayment.order_id;
  const { error } = await supabaseAdmin.rpc("claim_stripe_order_refund", {
    p_order_id: orderId,
    p_account_id: accountId,
    p_mode: mode,
  });
  if (error) throw new Error("Only a confirmed payment can be refunded.");

  const payment = await loadStripeOrderPayment(orderId, mode);
  if (payment.refund_status === "succeeded" || payment.refund_status === "failed") return;
  const intent = payment.stripe_payment_intent_id;
  const requested = payment.refund_requested_at;
  if (!intent || !requested) throw new Error("The payment is unavailable for refund.");

  let refund;
  if (payment.refund_id) {
    refund = await stripe.refunds.retrieve(payment.refund_id);
  } else if (Date.now() - Date.parse(requested) >= STRIPE_WRITE_RETRY_MS) {
    for await (const existing of stripe.refunds.list({ payment_intent: intent })) {
      if (
        existing.metadata?.["flow"] === CHECKOUT_FLOW &&
        existing.metadata?.["order_id"] === orderId
      ) {
        refund = existing;
        break;
      }
    }
    if (!refund) throw new Error("The first refund attempt must be reconciled before retrying.");
  } else {
    refund = await stripe.refunds.create(
      {
        payment_intent: intent,
        amount: payment.amount_cents,
        metadata: { flow: CHECKOUT_FLOW, order_id: orderId },
      },
      { idempotencyKey: "legacyrx-order-refund:" + orderId },
    );
  }
  await saveStripeOrderRefund(account, orderId, refund);
}
