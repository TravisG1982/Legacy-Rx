import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

// Existing checkout links retain access to their original test receipts.
export const getStripeTestOrderStatus = createServerFn({ method: "POST" })
  .validator(z.object({ orderId: z.string().uuid(), token: z.string().regex(/^[0-9a-f]{64}$/) }))
  .handler(async ({ data }) => {
    const { tokenMatches } = await import("./stripe-test.server");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: order, error } = await supabaseAdmin
      .from("payment_test_orders")
      .select("order_number, status, amount_cents, access_token_hash")
      .eq("id", data.orderId)
      .maybeSingle();
    if (error) throw new Error("Could not load this order right now.");
    if (!order || !tokenMatches(data.token, order.access_token_hash)) {
      throw new Error("This order is not available.");
    }
    return {
      orderNumber: order.order_number,
      status: order.status,
      amountCents: order.amount_cents,
    };
  });
