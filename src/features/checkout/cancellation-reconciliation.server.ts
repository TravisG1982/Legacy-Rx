import { requireRefundActions } from "./refund-access.server";
import { z } from "zod";
import { belugaMasterIdForReference } from "@/integrations/beluga/beluga-webhook.server";
import { verifyRefund } from "./refund-verification.server";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { loadStripeOrderPayment, type StripePaymentAccount } from "./stripe-order-checkout.server";
import { completeClaimedFullRefund } from "./stripe-order-refunds.server";

const decision = z.enum([
  "refund",
  "refunded",
  "processing",
  "resolved",
  "unavailable",
  "pharmacy",
  "payment",
  "conflict",
  "unverified",
]);

export async function reconcileCancellation(account: StripePaymentAccount, orderId: string) {
  await requireRefundActions(account);
  const payment = await loadStripeOrderPayment(orderId, account.mode);
  const intent = payment.stripe_payment_intent_id;
  if (
    payment.stripe_account_id !== account.accountId ||
    !intent ||
    payment.payment_status !== "paid"
  )
    return { outcome: "unavailable" } as const;
  const { data: attempt, error } = await supabaseAdmin
    .from("beluga_order_cancellations")
    .select("master_id,outcome,intake_expired,api_outcome")
    .eq("order_id", orderId)
    .maybeSingle();
  if (error || !attempt) throw new Error("Order cancellation not found.");
  if (attempt.outcome === "resolved") return { outcome: "resolved" } as const;

  const masterId = attempt.master_id ?? belugaMasterIdForReference(orderId);
  const { visit, status } = await verifyRefund(account, payment, masterId, {
    verifyResolution: attempt.api_outcome === "resolved",
    expiry:
      attempt.intake_expired && attempt.api_outcome !== "resolved"
        ? attempt.master_id
          ? "expired"
          : "unopened"
        : undefined,
  });
  if (status === "pending" || status === "succeeded")
    return { outcome: "canceled", refund: status } as const;

  const result = await supabaseAdmin.rpc("reconcile_order_cancellation", {
    p_mode: account.mode,
    p_order_id: orderId,
    p_master_id: masterId,
    p_account_id: account.accountId,
    p_intent: intent,
    p_amount: payment.amount_cents,
    p_visit: visit,
    p_payment: status,
  });
  if (result.error) throw new Error("Could not reconcile the order cancellation.");
  const state = decision.parse(result.data);
  if (state === "refunded") return { outcome: "canceled", refund: "succeeded" } as const;
  if (state !== "refund") return { outcome: state } as const;
  const refund = await completeClaimedFullRefund(account, orderId);
  return { outcome: "canceled", refund } as const;
}
