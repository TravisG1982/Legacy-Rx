import type Stripe from "stripe";
import { z } from "zod";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import {
  CHECKOUT_FLOW,
  STRIPE_WRITE_RETRY_MS,
  loadStripeOrderPayment,
  type StripePaymentAccount,
} from "./stripe-order-checkout.server";

const claimSchema = z.object({
  createdAt: z.string().datetime({ offset: true }),
  paymentIntent: z.string(),
  refundId: z.string().nullable(),
});

const cents = z.number().int().min(0).max(2_147_483_647);
export const sandboxCancellationState = z.enum([
  "ready",
  "unavailable",
  "uncertain",
  "canceled",
  "resolved",
]);
const sandboxPaymentSchema = z.object({
  paymentIntent: z.string().nullable(),
  availableCents: cents,
  active: z.object({ id: z.string().uuid(), amountCents: cents, canClose: z.boolean() }).nullable(),
  cancellation: sandboxCancellationState,
  canResumeCancellationRefund: z.boolean(),
});

export async function loadAdminSandboxRefundPayment(orderId: string, accountId: string) {
  const { data, error } = await supabaseAdmin.rpc("admin_sandbox_refund_payment", {
    p_order_id: orderId,
    p_account_id: accountId,
  });
  if (error) throw new Error("Stripe Sandbox payment unavailable.");
  const payment = sandboxPaymentSchema.parse(data);
  if (
    !payment.paymentIntent ||
    payment.active ||
    payment.availableCents > 0 ||
    (payment.cancellation !== "unavailable" && payment.cancellation !== "resolved")
  ) {
    return { ...payment, canResumeEarlierFullRefund: false };
  }

  // Older checkout pages could start a full test refund without an admin request.
  const order = await loadStripeOrderPayment(orderId, "test");
  return {
    ...payment,
    canResumeEarlierFullRefund:
      order.stripe_account_id === accountId &&
      order.stripe_payment_intent_id === payment.paymentIntent &&
      order.payment_status === "paid" &&
      Boolean(order.refund_requested_at) &&
      (order.refund_status === null || order.refund_status === "pending"),
  };
}

function refundStatus(refund: Stripe.Refund) {
  if (refund.status === "succeeded") return "succeeded";
  if (refund.status === "failed" || refund.status === "canceled") return "failed";
  return "pending";
}

async function findSandboxRefund(stripe: Stripe, paymentIntent: string, requestId: string) {
  for await (const refund of stripe.refunds.list({ payment_intent: paymentIntent })) {
    if (refund.metadata?.["refund_request_id"] === requestId) return refund;
  }
}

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
  const receipt = {
    p_order_id: orderId,
    p_account_id: account.accountId,
    p_payment_intent_id: paymentId,
    p_amount_cents: refund.amount,
    p_currency: refund.currency,
    p_refund_id: refund.id,
    p_refund_status: refundStatus(refund),
  };
  const requestId = refund.metadata?.["refund_request_id"];
  if (
    requestId !== undefined &&
    (account.mode !== "test" || !z.string().uuid().safeParse(requestId).success)
  )
    throw new Error("Stripe refund does not match a Sandbox request.");
  const { error } = requestId
    ? await supabaseAdmin.rpc("save_admin_sandbox_refund", { ...receipt, p_request_id: requestId })
    : await supabaseAdmin.rpc("save_stripe_order_refund", { ...receipt, p_mode: account.mode });
  if (error) throw new Error("Could not save the Stripe refund.");
}

export async function refundSandboxOrder(
  account: StripePaymentAccount,
  input: {
    actorId: string;
    orderId: string;
    requestId: string;
    amountCents: number;
    expectedAvailableCents: number;
  },
) {
  if (account.mode !== "test") throw new Error("Stripe Sandbox is unavailable.");
  const { stripe, accountId } = account;
  const { actorId, orderId, requestId, amountCents, expectedAvailableCents } = input;
  const { data, error } = await supabaseAdmin.rpc("claim_admin_sandbox_refund", {
    p_actor_id: actorId,
    p_order_id: orderId,
    p_account_id: accountId,
    p_request_id: requestId,
    p_amount_cents: amountCents,
    p_expected_available_cents: expectedAvailableCents,
  });
  if (error) throw new Error("The refund could not be reserved. Refresh the order and try again.");
  const claim = claimSchema.parse(data);
  const metadata = { flow: CHECKOUT_FLOW, order_id: orderId, refund_request_id: requestId };
  let refund: Stripe.Refund | undefined;
  if (claim.refundId) {
    refund = await stripe.refunds.retrieve(claim.refundId);
  } else if (Date.now() - Date.parse(claim.createdAt) < STRIPE_WRITE_RETRY_MS) {
    try {
      refund = await stripe.refunds.create(
        { payment_intent: claim.paymentIntent, amount: amountCents, metadata },
        { idempotencyKey: "legacyrx-admin-refund:" + requestId },
      );
    } catch {
      // A POST can create a refund even when the response is lost or reports an error.
      refund = await findSandboxRefund(stripe, claim.paymentIntent, requestId);
    }
  } else {
    refund = await findSandboxRefund(stripe, claim.paymentIntent, requestId);
  }
  if (!refund || refund.metadata?.["refund_request_id"] !== requestId)
    throw new Error(
      "Stripe has not confirmed this request. Review the payment in Stripe before retrying.",
    );
  await saveStripeOrderRefund(account, orderId, refund);
  return refundStatus(refund);
}

export async function closeReviewedSandboxRefund(
  account: StripePaymentAccount,
  { actorId, orderId, requestId }: { actorId: string; orderId: string; requestId: string },
) {
  if (account.mode !== "test") throw new Error("Stripe Sandbox is unavailable.");
  const { stripe, accountId } = account;
  const { active, paymentIntent } = await loadAdminSandboxRefundPayment(orderId, accountId);
  if (active?.id !== requestId || !active.canClose) {
    throw new Error("This refund request is no longer eligible to close.");
  }
  if (!paymentIntent) throw new Error("Stripe Sandbox payment unavailable.");

  const refund = await findSandboxRefund(stripe, paymentIntent, requestId);
  if (refund) {
    await saveStripeOrderRefund(account, orderId, refund);
    return refundStatus(refund);
  }

  // Staff confirmed the outcome in Stripe. The lookup alone is not proof that a POST failed.
  const { error } = await supabaseAdmin.rpc("close_admin_sandbox_refund", {
    p_actor_id: actorId,
    p_order_id: orderId,
    p_account_id: accountId,
    p_request_id: requestId,
  });
  if (error) throw new Error("Could not close the refund request. Refresh the refund details.");
  return "closed" as const;
}

/** The caller authorizes the refund. This operation only accepts the order's confirmed full payment. */
export async function refundStripeOrder(account: StripePaymentAccount, orderId: string) {
  const { stripe, accountId, mode } = account;
  const { error } = await supabaseAdmin.rpc("claim_stripe_order_refund", {
    p_order_id: orderId,
    p_account_id: accountId,
    p_mode: mode,
  });
  if (error) throw new Error("Only a confirmed payment can be refunded.");

  const payment = await loadStripeOrderPayment(orderId, mode);
  if (payment.payment_status === "refunded") return "succeeded";
  if (payment.refund_status === "succeeded" || payment.refund_status === "failed")
    return payment.refund_status;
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
        existing.metadata?.["order_id"] === orderId &&
        !existing.metadata?.["refund_request_id"]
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
  return refundStatus(refund);
}
