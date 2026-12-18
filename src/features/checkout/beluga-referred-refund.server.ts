import { requireRefundActions } from "./refund-access.server";
import { z } from "zod";
import { includedConsultationCents } from "@/features/catalog/branded-pricing";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { refundPolicyVersion } from "./refund-policy";
import { hasCurrentRefundPolicy } from "./refund-policy.server";
import { verifyRefund } from "./refund-verification.server";
import {
  CHECKOUT_FLOW,
  STRIPE_WRITE_RETRY_MS,
  loadStripeOrderPayment,
  type StripePaymentAccount,
} from "./stripe-order-checkout.server";
import { refundStatus, saveStripeOrderRefund } from "./stripe-order-refunds.server";

const decision = z.union([
  z.object({
    state: z.literal("refund"),
    operationId: z.string().uuid(),
    amountCents: z.number().int().positive(),
    createdAt: z.string().datetime({ offset: true }),
  }),
  z.object({
    state: z.enum([
      "recorded",
      "processing",
      "unavailable",
      "pharmacy",
      "payment",
      "conflict",
      "policy",
      "unverified",
    ]),
  }),
]);

// Called only for a durable receipt. The database repeats eligibility checks
// under the order lock before authorizing a specific amount and operation.
export async function reconcileReferral(account: StripePaymentAccount, orderId: string) {
  await requireRefundActions(account);
  const payment = await loadStripeOrderPayment(orderId, account.mode);
  const intent = payment.stripe_payment_intent_id;
  if (
    payment.stripe_account_id !== account.accountId ||
    !intent ||
    payment.payment_status !== "paid"
  )
    return "unavailable";
  const job = await supabaseAdmin
    .from("checkout_referral_refunds")
    .select("master_id,operation_id,claimed_at,amount_cents,stripe_refund_id")
    .eq("order_id", orderId)
    .maybeSingle();
  if (job.error || !job.data) throw new Error("Order refund operation not found.");
  const { visit, status, priorRefunds, refunded } = await verifyRefund(
    account,
    payment,
    job.data.master_id,
    {
      operation: job.data,
    },
  );
  if (status === "pending" || status === "succeeded" || status === "failed") return status;

  const result = await supabaseAdmin.rpc("claim_referral_refund", {
    p_mode: account.mode,
    p_order_id: orderId,
    p_master_id: job.data.master_id,
    p_account_id: account.accountId,
    p_intent: intent,
    p_amount: payment.amount_cents,
    p_version: refundPolicyVersion,
    p_fee: includedConsultationCents,
    p_visit: visit,
    p_payment: status,
    p_prior_refunds: priorRefunds,
  });
  if (result.error) throw new Error("Could not reserve the order refund.");
  const claim = decision.parse(result.data);
  if (claim.state !== "refund") return claim.state;
  if (
    visit !== "resolved" ||
    status !== "verified" ||
    !hasCurrentRefundPolicy(payment) ||
    claim.operationId !== job.data.operation_id ||
    claim.amountCents !== payment.amount_cents - includedConsultationCents - refunded ||
    Date.now() - Date.parse(claim.createdAt) >= STRIPE_WRITE_RETRY_MS
  )
    throw new Error("Order refund requires reconciliation.");

  // A lost response is reconciled by operation ID on the next run.
  // Neither the metadata nor the idempotency key identifies the medical outcome.
  await requireRefundActions(account);
  const refund = await account.stripe.refunds.create(
    {
      payment_intent: intent,
      amount: claim.amountCents,
      metadata: { flow: CHECKOUT_FLOW, order_id: orderId, operation_id: claim.operationId },
    },
    { idempotencyKey: "legacyrx-automatic-refund:" + claim.operationId },
  );
  if (
    refund.payment_intent !== intent ||
    refund.amount !== claim.amountCents ||
    refund.currency !== "usd" ||
    refund.metadata?.operation_id !== claim.operationId
  )
    throw new Error("Stripe refund does not match the order operation.");
  await saveStripeOrderRefund(account, orderId, refund);
  return refundStatus(refund);
}
