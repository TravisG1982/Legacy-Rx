import { requireRefundActions } from "./refund-access.server";
import { z } from "zod";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { belugaApiConfigured, belugaVisitClient } from "@/integrations/beluga/beluga-api.server";
import { belugaMasterIdSchema } from "@/integrations/beluga/beluga-visit-schemas";
import { cancellationState } from "./stripe-order-refunds.server";
import { reconcileCancellation } from "./cancellation-reconciliation.server";
import { checkRefundPayment } from "./refund-verification.server";
import { loadStripeOrderPayment, type StripePaymentAccount } from "./stripe-order-checkout.server";

const claim = z.union([
  z.object({ state: z.literal("claimed"), masterId: belugaMasterIdSchema }),
  z.object({ state: cancellationState.exclude(["ready"]) }),
]);

export async function cancelClaimedVisit(
  account: StripePaymentAccount,
  orderId: string,
  actorId: string | null,
  masterId: string,
) {
  await requireRefundActions(account);
  const { outcome, alreadyProcessed } = await belugaVisitClient(account.mode).cancelVisit(masterId);
  const { error } = await supabaseAdmin.rpc("save_beluga_cancellation", {
    p_mode: account.mode,
    p_account_id: account.accountId,
    p_actor_id: actorId,
    p_order_id: orderId,
    p_master_id: masterId,
    p_outcome: outcome,
    p_already_processed: alreadyProcessed,
  });
  if (error) throw new Error("Could not save the Beluga cancellation result.");
}

// Read providers before claiming. A failed lookup must not consume the one
// cancellation attempt. The claim rechecks local receipts under the payment lock.
async function checkCancellation(account: StripePaymentAccount, orderId: string) {
  if (!belugaApiConfigured(account.mode)) return { state: "unavailable" } as const;
  const payment = await loadStripeOrderPayment(orderId, account.mode);
  if (
    payment.order_id !== orderId ||
    payment.stripe_account_id !== account.accountId ||
    payment.payment_status !== "paid" ||
    !payment.stripe_payment_intent_id ||
    payment.refund_requested_at ||
    payment.refund_status
  )
    return { state: "unavailable" } as const;
  const { data, error } = await supabaseAdmin
    .from("beluga_visits")
    .select("master_id")
    .match({ order_id: orderId, environment: account.mode, creation_status: "created" })
    .maybeSingle();
  if (error || !data) return { state: "unavailable" } as const;

  const funds = await checkRefundPayment(account, payment).catch(() => "unverified" as const);
  if (funds !== "verified")
    return { state: funds === "unverified" ? "unverified" : "payment" } as const;
  const visit = await belugaVisitClient(account.mode)
    .refundVisitStatus(data.master_id, "cancel")
    .catch(() => "unverified" as const);
  if (visit !== "open")
    return {
      state: visit === "pharmacy" ? "pharmacy" : visit === "conflict" ? "conflict" : "unverified",
    } as const;
  return { state: "ready", masterId: data.master_id } as const;
}

export async function cancelOrderVisit(
  account: StripePaymentAccount,
  { orderId, actorId }: { orderId: string; actorId: string },
) {
  await requireRefundActions(account);

  const check = await checkCancellation(account, orderId);
  const { data, error } = await supabaseAdmin.rpc("claim_beluga_cancellation", {
    p_mode: account.mode,
    p_actor_id: actorId,
    p_order_id: orderId,
    p_account_id: account.accountId,
    p_can_start: check.state === "ready",
  });
  if (error) throw new Error("Could not reserve the order cancellation.");
  const reservation = claim.parse(data);
  if (reservation.state === "resolved") return { outcome: "resolved" } as const;
  if (reservation.state === "unavailable" || reservation.state === "claimed") {
    if (check.state !== "ready") return { outcome: check.state } as const;
    if (reservation.state !== "claimed" || check.masterId !== reservation.masterId)
      return { outcome: "unavailable" } as const;
    await cancelClaimedVisit(account, orderId, actorId, reservation.masterId);
  }
  return reconcileCancellation(account, orderId);
}
