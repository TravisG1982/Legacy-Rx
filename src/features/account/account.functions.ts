import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { orderProgressColumns } from "@/features/orders/order-progress";

// ILIKE is case-insensitive, but its pattern characters must be treated as
// literal email characters (underscores are common in addresses).
const emailPattern = (email: string) => email.replace(/[\\%_]/g, "\\$&");

export const getMyAccount = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { verifiedAccountEmail, sameVerifiedEmail } = await import("./account-access.server");
    const userId = context.userId;
    const email = await verifiedAccountEmail(userId);
    const { readAdminAssignment } = await import("@/features/admin/admin-access.server");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    // Orders are matched by the verified account email (checkout doesn't require sign-in).
    const [linkedOrders, hasAdminRole] = await Promise.all([
      supabaseAdmin
        .from("order_overviews")
        .select(
          `id,environment,order_number,product_name,total,status,created_at,email,full_refund_requested,${orderProgressColumns}`,
        )
        .eq("user_id", userId)
        .ilike("email", emailPattern(email))
        .neq("environment", "stripe_test")
        .neq("status", "pending_payment")
        .order("created_at", { ascending: false })
        .limit(50),
      readAdminAssignment(userId).then(Boolean, () => false),
    ]);
    if (linkedOrders.error) throw new Error("Could not load your orders.");
    const orders = (linkedOrders.data ?? [])
      .filter((order) => sameVerifiedEmail(order.email, email))
      .map(({ id, environment, full_refund_requested, ...order }) => ({
        ...order,
        receiptOrderId:
          environment === "stripe_live" &&
          (order.payment_status === "paid" || order.payment_status === "refunded")
            ? id
            : null,
        intakeOrderId:
          environment === "stripe_live" &&
          order.status === "paid" &&
          order.payment_status === "paid" &&
          !full_refund_requested &&
          order.refund_status !== "pending" &&
          !order.cancellation_requested &&
          !order.intake_submitted &&
          !order.consultation_completed &&
          !order.prescription_written
            ? id
            : null,
      }));
    return { email, orders, hasAdminRole };
  });

export const getMyOrderReceipt = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(z.object({ orderId: z.string().uuid() }))
  .handler(async ({ data, context }) => {
    const { setResponseHeader } = await import("@tanstack/react-start/server");
    const { loadVerifiedOrderReceipt } = await import("./account-order-receipt.server");
    setResponseHeader("Cache-Control", "no-store");
    try {
      return { url: await loadVerifiedOrderReceipt(context.userId, data.orderId) };
    } catch {
      throw new Error("Could not open your receipt.");
    }
  });

/** Each status request independently verifies the account email and order ownership. */
export const getMyOrderStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ orderNumber: z.string().trim().min(1).max(64) }).parse(d),
  )
  .handler(async ({ data, context }) => {
    const { loadVerifiedOrderStatus } = await import("./account-order-status.server");
    return loadVerifiedOrderStatus(context.userId, data.orderNumber);
  });
