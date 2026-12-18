import { belugaApiConfigured } from "@/integrations/beluga/beluga-api.server";
import { belugaWebhookEnvironment } from "@/integrations/beluga/beluga-webhook.server";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { stripeWebhookConnection, type StripeMode } from "./stripe-checkout-config.server";
import type { StripePaymentAccount } from "./stripe-order-checkout.server";

// Always derive the mode and account from the server. A production key alone
// does not activate operations. Receipt ingestion remains available during a pause.
export async function refundActionsEnabled(mode: StripeMode, accountId: string) {
  if (mode === "test") return true;
  if (mode !== "live" || !belugaApiConfigured(mode) || belugaWebhookEnvironment() !== mode)
    return false;
  const { data, error } = await supabaseAdmin.rpc("refund_actions_enabled", {
    p_mode: mode,
    p_account_id: accountId,
  });
  if (error) throw new Error("Unable to verify payment operation access.");
  return data === true;
}

export async function requireRefundActions(account: StripePaymentAccount) {
  if (!(await refundActionsEnabled(account.mode, account.accountId)))
    throw new Error("Payment actions are unavailable.");
}

export async function adminRefundAccount(role: "owner" | "staff") {
  const connection = stripeWebhookConnection();
  if (!connection || (connection.mode === "live" && role !== "owner")) return null;
  const { mode, stripe } = connection;
  const accountId = await connection.accountId();
  return (await refundActionsEnabled(mode, accountId)) ? { mode, stripe, accountId } : null;
}
