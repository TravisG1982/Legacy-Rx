import { z } from "zod";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { belugaApiConfigured, belugaVisitClient } from "@/integrations/beluga/beluga-api.server";
import { belugaMasterIdSchema } from "@/integrations/beluga/beluga-visit-schemas";
import { refundStripeOrder, sandboxCancellationState } from "./stripe-order-refunds.server";
import type { StripePaymentAccount } from "./stripe-order-checkout.server";

const claim = z.union([
  z.object({ state: z.literal("claimed"), masterId: belugaMasterIdSchema }),
  z.object({ state: sandboxCancellationState.exclude(["ready"]) }),
]);

async function recordCancellation(orderId: string, actorId: string, masterId: string) {
  const outcome = await belugaVisitClient("test").cancelSandboxVisit(masterId);
  const { error } = await supabaseAdmin.rpc("save_sandbox_beluga_cancellation", {
    p_actor_id: actorId,
    p_order_id: orderId,
    p_master_id: masterId,
    p_outcome: outcome,
  });
  if (error) throw new Error("Could not save the Beluga cancellation result.");
  return outcome;
}

export async function cancelSandboxOrder(
  account: StripePaymentAccount,
  { orderId, actorId }: { orderId: string; actorId: string },
) {
  if (account.mode !== "test") throw new Error("Sandbox cancellation is unavailable.");

  const { data, error } = await supabaseAdmin.rpc("claim_sandbox_beluga_cancellation", {
    p_actor_id: actorId,
    p_order_id: orderId,
    p_account_id: account.accountId,
    p_can_start: belugaApiConfigured("test"),
  });
  if (error) throw new Error("Could not reserve the Sandbox cancellation.");
  const reservation = claim.parse(data);
  const outcome =
    reservation.state === "claimed"
      ? await recordCancellation(orderId, actorId, reservation.masterId)
      : reservation.state;
  if (outcome !== "canceled") return { outcome } as const;

  const refund = await refundStripeOrder(account, orderId);
  return { outcome, refund } as const;
}
