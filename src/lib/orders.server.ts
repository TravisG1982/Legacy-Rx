// src/lib/orders.server.ts — order housekeeping.
// Server-only; imported lazily from handlers.

/** Orders left unpaid for 24h become "abandoned" when the admin leads list loads. */
export async function sweepAbandonedOrders() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  await supabaseAdmin
    .from("orders")
    .update({ status: "abandoned" })
    .eq("status", "pending_payment")
    .neq("environment", "stripe_test")
    .neq("environment", "stripe_live")
    .lt("created_at", cutoff);
}
