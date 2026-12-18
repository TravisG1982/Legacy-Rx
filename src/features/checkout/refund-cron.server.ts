import { reconcileAuthorization } from "./stripe-authorization.server";
import { belugaApiConfigured } from "@/integrations/beluga/beluga-api.server";
import { belugaWebhookEnvironment } from "@/integrations/beluga/beluga-webhook.server";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { refundActionsEnabled } from "./refund-access.server";
import { cronAuthorized } from "@/lib/cron.server";
import { reconcileReferral } from "./beluga-referred-refund.server";
import { reconcileCancellation } from "./cancellation-reconciliation.server";
import { expireIntake } from "./intake-expiry.server";
import { stripeWebhookConnection } from "./stripe-checkout-config.server";

const headers = { "Cache-Control": "no-store" };
const handlers = {
  authorization: reconcileAuthorization,
  cancellation: reconcileCancellation,
  referral: reconcileReferral,
  expiry: expireIntake,
};

export async function checkCheckoutRefunds(request: Request) {
  if (!cronAuthorized(request))
    return Response.json({ error: "Unauthorized" }, { status: 401, headers });
  const connection = stripeWebhookConnection();
  if (
    !connection ||
    belugaWebhookEnvironment() !== connection.mode ||
    !belugaApiConfigured(connection.mode)
  )
    return Response.json({ checked: 0 }, { headers });

  try {
    const accountId = await connection.accountId();
    if (!(await refundActionsEnabled(connection.mode, accountId)))
      return Response.json({ checked: 0 }, { headers });
    const { data, error } = await supabaseAdmin.rpc("due_checkout_refunds", {
      p_mode: connection.mode,
      p_account_id: accountId,
    });
    if (error || !data) throw new Error("Could not load the queue.");
    const account = { stripe: connection.stripe, mode: connection.mode, accountId };
    const results = await Promise.allSettled(
      data.map(({ order_id, kind }) => handlers[kind](account, order_id)),
    );
    const failed = results.filter((result) => result.status === "rejected").length;
    return Response.json(
      { checked: results.length, failed },
      { status: failed ? 503 : 200, headers },
    );
  } catch {
    return Response.json({ error: "Could not check refunds." }, { status: 503, headers });
  }
}
