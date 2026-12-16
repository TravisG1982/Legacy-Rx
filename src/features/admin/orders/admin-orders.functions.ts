import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { ADMIN_ORDER_FILTERS, orderProgressColumns } from "@/features/orders/order-progress";

const PAGE_SIZE = 25;
const [allStatuses, ...orderStatuses] = ADMIN_ORDER_FILTERS;
const orderFilter = z.object({
  search: z.string().trim().max(120),
  status: z.enum([allStatuses[0], ...orderStatuses.map(([value]) => value)]),
  page: z.number().int().min(1).max(10_000),
  sandbox: z.boolean().optional(),
});

export type AdminOrderFilter = z.infer<typeof orderFilter>;

export const defaultAdminOrderFilter: AdminOrderFilter = { search: "", status: "all", page: 1 };

export const listAdminOrders = createServerFn({ method: "POST" })
  .validator((input: AdminOrderFilter) => input)
  .handler(async ({ data }) => {
    const { requireAdminAccess, auditAdminAction, validateAdminInput } =
      await import("@/features/admin/admin-access.server");
    const { stripeCheckoutMode } = await import("@/features/checkout/stripe-checkout-config.server");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const actor = await requireAdminAccess("view_orders", "view_orders", "order");
    const { search, status, page, sandbox } = await validateAdminInput(
      actor.userId,
      "view_orders",
      "order",
      data,
      orderFilter.parse,
    );
    const sandboxAvailable =
      actor.permissions.manage_order_refunds && stripeCheckoutMode() === "test";
    if (sandbox && !sandboxAvailable) {
      await auditAdminAction(actor.userId, "view_sandbox_orders", "order", null, "denied");
      throw new Error("Stripe Sandbox order access is unavailable.");
    }
    const offset = (page - 1) * PAGE_SIZE;
    const query = supabaseAdmin
      .from("order_overviews")
      .select(`id,order_number,created_at,email,product_name,total,status,${orderProgressColumns}`)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(offset, offset + PAGE_SIZE);
    if (sandbox) query.eq("environment", "stripe_test");
    else query.neq("environment", "stripe_test");
    if (search) query.ilike("search_text", `%${search.replace(/[\\%_]/g, "\\$&")}%`);
    if (status === "paid_intake_unconfirmed") {
      query
        .eq("environment", sandbox ? "stripe_test" : "stripe_live")
        .eq("status", "paid")
        .eq("payment_status", "paid")
        .eq("intake_submitted", false)
        .eq("consultation_completed", false)
        .eq("prescription_written", false)
        .eq("cancellation_requested", false)
        .or("refund_status.is.null,refund_status.neq.pending");
    } else if (status !== "all") {
      query.eq("status", status);
    }
    const { data: rows, error } = await query;
    await auditAdminAction(
      actor.userId,
      "view_orders",
      "order",
      null,
      error ? "failure" : "success",
    );
    if (error) throw new Error("Could not load orders.");
    return {
      orders: rows.slice(0, PAGE_SIZE),
      hasNextPage: rows.length > PAGE_SIZE,
      sandboxAvailable,
    };
  });
