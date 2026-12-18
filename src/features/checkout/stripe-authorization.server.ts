import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { belugaVisitClient } from "@/integrations/beluga/beluga-api.server";
import { belugaMasterIdForReference } from "@/integrations/beluga/beluga-webhook.server";
import { requireRefundActions } from "./refund-access.server";
import { fundsState } from "./stripe-funds.server";
import { loadStripeOrderPayment, type StripePaymentAccount } from "./stripe-order-checkout.server";

// Only the signed Checkout handler can register a hold. This path has no
// refund or capture primitive, even if the provider state changes mid-request.
export async function reconcileAuthorization(
  account: StripePaymentAccount,
  orderId: string,
  actorId: string | null = null,
) {
  await requireRefundActions(account);
  const { mode, accountId, stripe } = account;
  const order = await loadStripeOrderPayment(orderId, mode);
  const { stripe_payment_intent_id: id, stripe_session_id: session, amount_cents: amount } = order;
  if (
    order.order_id !== orderId ||
    order.stripe_account_id !== accountId ||
    !id ||
    !session ||
    order.payment_status !== "authorized" ||
    order.refund_requested_at
  )
    return "unavailable";

  const read = async () => {
    const intent = await stripe.paymentIntents.retrieve(id, { expand: ["latest_charge"] });
    return fundsState(intent, mode, id, amount, "checkout");
  };
  const binding = {
    p_mode: mode,
    p_account_id: accountId,
    p_order_id: orderId,
    p_intent: id,
    p_session_id: session,
    p_amount: amount,
    p_actor_id: actorId,
  };
  async function record(result: "authorized" | "released" | "paid", unopened = false) {
    const { data, error } = await supabaseAdmin.rpc("reconcile_checkout_authorization", {
      ...binding,
      p_result: result,
      p_unopened: unopened,
    });
    if (error) throw new Error("Could not reconcile the authorization.");
    return data;
  }

  const state = await read();
  if (state === "review") return "unavailable";
  if (state !== "authorized") return record(state);
  let decision = await record(state);
  if (decision === "verify_intake" && !actorId) {
    const evidence = await belugaVisitClient(mode).refundVisitStatus(
      belugaMasterIdForReference(orderId),
      "expiry",
    );
    if (evidence !== "missing") return "unavailable";
    decision = await record(state, true);
  }
  if (decision !== "release") return decision;

  await requireRefundActions(account);
  const result = await stripe.paymentIntents
    .cancel(
      id,
      {},
      {
        idempotencyKey: "legacyrx-release:" + orderId,
      },
    )
    .catch(() => null);
  const actual =
    result && fundsState(result, mode, id, amount, "checkout") === "released"
      ? "released"
      : await read();
  if (actual === "released" || actual === "paid") return record(actual);
  return "processing";
}
