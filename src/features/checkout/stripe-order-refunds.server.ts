import { fundsState } from "./stripe-funds.server";
import { requireRefundActions } from "./refund-access.server";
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
export const cancellationState = z.enum([
  "ready",
  "unavailable",
  "uncertain",
  "canceled",
  "resolved",
]);
const refundPaymentSchema = z.object({
  paymentIntent: z.string().nullable(),
  authorizedCents: cents.nullish(),
  availableCents: cents,
  active: z.object({ id: z.string().uuid(), amountCents: cents, canClose: z.boolean() }).nullable(),
  cancellation: cancellationState,
  intakeExpiry: z.boolean().optional(),
  reviewReason: z.enum(["pharmacy", "payment", "conflict", "unverified"]).nullish(),
  expiryReview: z.enum(["pharmacy", "payment", "conflict", "unverified"]).optional(),
  referralStatus: z
    .enum([
      "queued",
      "unverified",
      "conflict",
      "payment",
      "pharmacy",
      "policy",
      "processing",
      "pending",
      "succeeded",
      "failed",
    ])
    .optional(),
  canResumeCancellationRefund: z.boolean(),
});

export async function loadAdminRefundPayment(
  orderId: string,
  accountId: string,
  mode: StripePaymentAccount["mode"],
) {
  const { data, error } = await supabaseAdmin.rpc("admin_refund_payment", {
    p_mode: mode,
    p_order_id: orderId,
    p_account_id: accountId,
  });
  if (error) throw new Error("Stripe payment unavailable.");
  const payment = refundPaymentSchema.parse(data);
  if (
    mode !== "test" ||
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

export function refundStatus(refund: Stripe.Refund) {
  if (refund.status === "succeeded") return "succeeded";
  if (refund.status === "failed" || refund.status === "canceled") return "failed";
  return "pending";
}

async function findOrderRefund(stripe: Stripe, paymentIntent: string, requestId: string) {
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
    p_mode: account.mode,
    p_order_id: orderId,
    p_account_id: account.accountId,
    p_payment_intent_id: paymentId,
    p_amount_cents: refund.amount,
    p_currency: refund.currency,
    p_refund_id: refund.id,
    p_refund_status: refundStatus(refund),
  };
  const requestId = refund.metadata?.["refund_request_id"];
  const operationId = refund.metadata?.["operation_id"];
  if (operationId !== undefined) {
    if (requestId !== undefined || !z.string().uuid().safeParse(operationId).success)
      throw new Error("Stripe refund does not match an automatic operation.");
    const { error } = await supabaseAdmin.rpc("save_referral_refund", {
      ...receipt,
      p_operation_id: operationId,
    });
    if (error) throw new Error("Could not save the Stripe refund.");
    return;
  }
  if (requestId !== undefined && !z.string().uuid().safeParse(requestId).success)
    throw new Error("Stripe refund does not match an admin request.");
  const { error } = requestId
    ? await supabaseAdmin.rpc("save_admin_refund", { ...receipt, p_request_id: requestId })
    : await supabaseAdmin.rpc("save_stripe_order_refund", receipt);
  if (error) throw new Error("Could not save the Stripe refund.");
}

export async function refundOrderManually(
  account: StripePaymentAccount,
  input: {
    actorId: string;
    orderId: string;
    requestId: string;
    amountCents: number;
    expectedAvailableCents: number;
  },
) {
  await requireRefundActions(account);
  const { stripe, accountId } = account;
  const { actorId, orderId, requestId, amountCents, expectedAvailableCents } = input;
  const payment = await loadStripeOrderPayment(orderId, account.mode);
  const intentId = payment.stripe_payment_intent_id;
  if (
    !intentId ||
    payment.order_id !== orderId ||
    payment.stripe_account_id !== accountId ||
    payment.payment_status !== "paid"
  )
    throw new Error("Payment is unavailable.");
  const intent = await stripe.paymentIntents.retrieve(intentId, { expand: ["latest_charge"] });
  const charge = intent.latest_charge;
  if (
    fundsState(intent, account.mode, intentId, payment.amount_cents, "refund") !== "paid" ||
    !charge ||
    typeof charge === "string"
  )
    throw new Error("The payment is not fully captured.");
  // Recover a previous request if Stripe moved money before its receipt arrived.
  // A different balance never authorizes another POST.
  if (
    payment.amount_cents - charge.amount_refunded !== expectedAvailableCents ||
    charge.refunded !== false
  ) {
    const existing = await findOrderRefund(stripe, intentId, requestId);
    if (!existing || existing.amount !== amountCents)
      throw new Error("Check the current Stripe balance.");
    await saveStripeOrderRefund(account, orderId, existing);
    return refundStatus(existing);
  }
  const { data, error } = await supabaseAdmin.rpc("claim_admin_refund", {
    p_mode: account.mode,
    p_actor_id: actorId,
    p_order_id: orderId,
    p_account_id: accountId,
    p_request_id: requestId,
    p_amount_cents: amountCents,
    p_expected_available_cents: expectedAvailableCents,
  });
  if (error) throw new Error("The refund could not be reserved. Refresh the order and try again.");
  const claim = claimSchema.parse(data);
  if (claim.paymentIntent !== intentId) throw new Error("Stripe payment changed.");
  const metadata = { flow: CHECKOUT_FLOW, order_id: orderId, refund_request_id: requestId };
  let refund: Stripe.Refund | undefined;
  if (claim.refundId) {
    refund = await stripe.refunds.retrieve(claim.refundId);
  } else if (Date.now() - Date.parse(claim.createdAt) < STRIPE_WRITE_RETRY_MS) {
    await requireRefundActions(account);
    try {
      refund = await stripe.refunds.create(
        { payment_intent: claim.paymentIntent, amount: amountCents, metadata },
        { idempotencyKey: "legacyrx-admin-refund:" + requestId },
      );
    } catch {
      // A POST can create a refund even when the response is lost or reports an error.
      refund = await findOrderRefund(stripe, claim.paymentIntent, requestId);
    }
  } else {
    refund = await findOrderRefund(stripe, claim.paymentIntent, requestId);
  }
  if (!refund || refund.metadata?.["refund_request_id"] !== requestId)
    throw new Error(
      "Stripe has not confirmed this request. Review the payment in Stripe before retrying.",
    );
  await saveStripeOrderRefund(account, orderId, refund);
  return refundStatus(refund);
}

export async function closeReviewedRefund(
  account: StripePaymentAccount,
  { actorId, orderId, requestId }: { actorId: string; orderId: string; requestId: string },
) {
  await requireRefundActions(account);
  const { stripe, accountId } = account;
  const { active, paymentIntent } = await loadAdminRefundPayment(orderId, accountId, account.mode);
  if (active?.id !== requestId || !active.canClose) {
    throw new Error("This refund request is no longer eligible to close.");
  }
  if (!paymentIntent) throw new Error("Stripe payment unavailable.");

  const refund = await findOrderRefund(stripe, paymentIntent, requestId);
  if (refund) {
    await saveStripeOrderRefund(account, orderId, refund);
    return refundStatus(refund);
  }

  // Staff confirmed the outcome in Stripe. The lookup alone is not proof that a POST failed.
  const { error } = await supabaseAdmin.rpc("close_admin_refund", {
    p_mode: account.mode,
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
  await requireRefundActions(account);
  const { accountId, mode } = account;
  const { error } = await supabaseAdmin.rpc("claim_stripe_order_refund", {
    p_order_id: orderId,
    p_account_id: accountId,
    p_mode: mode,
  });
  if (error) throw new Error("Only a confirmed payment can be refunded.");

  return completeClaimedFullRefund(account, orderId);
}

// Cancellation reconciliation claims the same operation inside its database transaction.
export async function completeClaimedFullRefund(account: StripePaymentAccount, orderId: string) {
  await requireRefundActions(account);
  const { stripe, mode } = account;
  const payment = await loadStripeOrderPayment(orderId, mode);
  if (payment.stripe_account_id !== account.accountId)
    throw new Error("Stripe account does not match the order.");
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
        !existing.metadata?.["operation_id"] &&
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
