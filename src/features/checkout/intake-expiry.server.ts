import { requireRefundActions } from "./refund-access.server";
import { belugaApiConfigured, belugaVisitClient } from "@/integrations/beluga/beluga-api.server";
import { belugaMasterIdForReference } from "@/integrations/beluga/beluga-webhook.server";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { reconcileCancellation } from "./cancellation-reconciliation.server";
import { cancelClaimedVisit } from "./order-cancellation.server";
import { checkRefundPayment } from "./refund-verification.server";
import { loadStripeOrderPayment, type StripePaymentAccount } from "./stripe-order-checkout.server";

export async function expireIntake(account: StripePaymentAccount, orderId: string) {
  await requireRefundActions(account);
  if (!belugaApiConfigured(account.mode)) throw new Error("Order intake expiry is unavailable.");
  const payment = await loadStripeOrderPayment(orderId, account.mode);
  const intent = payment.stripe_payment_intent_id;
  if (
    payment.stripe_account_id !== account.accountId ||
    !intent ||
    payment.payment_status !== "paid"
  )
    return;

  // Read Stripe first so the intake check is as close as possible to cancelVisit.
  // A missing webhook, a booking or a holding visit alone cannot prove non-submission.
  const status = await checkRefundPayment(account, payment).catch(() => "unverified" as const);
  const masterId = belugaMasterIdForReference(orderId);
  const visit = await belugaVisitClient(account.mode)
    .refundVisitStatus(masterId, "expiry")
    .catch(() => "unverified" as const);
  const { data, error } = await supabaseAdmin.rpc("claim_intake_expiry", {
    p_mode: account.mode,
    p_order_id: orderId,
    p_master_id: masterId,
    p_account_id: account.accountId,
    p_intent: intent,
    p_amount: payment.amount_cents,
    p_visit: visit,
    p_payment: status,
  });
  if (error) throw new Error("Could not check the order intake deadline.");

  if (data === "cancel" && visit === "incomplete" && status === "verified") {
    await cancelClaimedVisit(account, orderId, null, masterId);
  } else if (data !== "unopened" || visit !== "missing" || status !== "verified") {
    return;
  }
  // Re-read both providers and all receipts after cancellation. Retries use
  // the normal cancellation queue and never repeat the cancellation POST.
  await reconcileCancellation(account, orderId);
}
