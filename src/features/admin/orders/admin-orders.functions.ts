import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import {
  ADMIN_ORDER_FILTERS,
  isFulfillmentStatus,
  orderProgressColumns,
} from "@/features/orders/order-progress";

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

export const refreshAdminOrderProgress = createServerFn({ method: "POST" })
  .validator((input: AdminOrderFilter) => input)
  .handler(async ({ data }) => {
    const { AdminAccessDenied } = await import("@/features/admin/admin-access.server");
    try {
      return { forbidden: false as const, page: await readAdminOrderPage(data, true) };
    } catch (error) {
      if (error instanceof AdminAccessDenied) return { forbidden: true as const };
      throw error;
    }
  });

export const listAdminOrders = createServerFn({ method: "POST" })
  .validator((input: AdminOrderFilter) => input)
  .handler(({ data }) => readAdminOrderPage(data, false));

export type AdminOrderPage = Awaited<ReturnType<typeof listAdminOrders>>;

async function readAdminOrderPage(data: AdminOrderFilter, background: boolean) {
  const { setResponseHeader } = await import("@tanstack/react-start/server");
  const { AdminAccessDenied, requireAdminAccess, auditAdminAction, validateAdminInput } =
    await import("@/features/admin/admin-access.server");
  const { belugaMasterIdForReference } =
    await import("@/integrations/beluga/beluga-webhook.server");
  const { stripeCheckoutMode } = await import("@/features/checkout/stripe-checkout-config.server");
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  setResponseHeader("Cache-Control", "no-store");
  const action = background ? "refresh_order_progress" : "view_orders";
  const actor = await requireAdminAccess("view_orders", action, "order");
  const { search, status, page, sandbox } = await validateAdminInput(
    actor.userId,
    action,
    "order",
    data,
    orderFilter.parse,
  );
  const mode = stripeCheckoutMode();
  const sandboxAvailable = actor.permissions.manage_order_refunds && mode === "test";
  if (sandbox && !sandboxAvailable) {
    await auditAdminAction(actor.userId, "view_sandbox_orders", "order", null, "denied");
    throw new AdminAccessDenied("Stripe Sandbox order access is unavailable.");
  }
  const { adminRefundAccount } = await import("@/features/checkout/refund-access.server");
  const liveRefunds =
    !sandbox &&
    actor.role === "owner" &&
    mode === "live" &&
    Boolean(await adminRefundAccount(actor.role).catch(() => null));
  const offset = (page - 1) * PAGE_SIZE;
  const stripeEnvironment = sandbox ? "stripe_test" : "stripe_live";
  const canManageNotes = !sandbox && actor.permissions.manage_order_notes;
  const canExport = actor.permissions.export_orders;
  const query = supabaseAdmin
    .from("order_fulfillment_overviews")
    .select(
      `id,order_number,created_at,email,product_name,total,status,environment,${orderProgressColumns}`,
    )
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .range(offset, offset + PAGE_SIZE);
  if (sandbox) query.eq("environment", "stripe_test");
  else query.neq("environment", "stripe_test");
  if (search) query.ilike("search_text", `%${search.replace(/[\\%_]/g, "\\$&")}%`);
  if (status === "paid_intake_unconfirmed") {
    query
      .eq("environment", stripeEnvironment)
      .eq("status", "paid")
      .eq("payment_status", "paid")
      .eq("intake_submitted", false)
      .eq("consultation_completed", false)
      .eq("prescription_written", false)
      .eq("cancellation_requested", false)
      .or("refund_status.is.null,refund_status.neq.pending");
  } else if (status !== "all") {
    query.eq(isFulfillmentStatus(status) ? "fulfillment_status" : "status", status);
  }
  const { data: rows, error } = await query;
  if (!background || error) {
    await auditAdminAction(actor.userId, action, "order", null, error ? "failure" : "success");
  }
  if (error) throw new Error("Could not load orders.");
  const orders = rows?.slice(0, PAGE_SIZE) ?? [];
  const visitIds = orders
    .filter(
      (order) =>
        order.environment === stripeEnvironment &&
        order.status === "paid" &&
        order.payment_status === "paid" &&
        !order.intake_submitted &&
        !order.consultation_completed &&
        !order.prescription_written &&
        !order.cancellation_requested &&
        order.refund_status !== "pending",
    )
    .map((order) => belugaMasterIdForReference(order.id));
  // Limit the relation per order so a long history cannot crowd out another order.
  // Don't fetch note text, author details or notes for unauthorized viewers.
  const [noteOrders, visits] = await Promise.all([
    canManageNotes && orders.length
      ? supabaseAdmin
          .from("orders")
          .select("id,admin_order_notes!inner(order_id)")
          .in(
            "id",
            orders.map(({ id }) => id),
          )
          .limit(1, { referencedTable: "admin_order_notes" })
      : null,
    visitIds.length
      ? supabaseAdmin
          .from("beluga_visits")
          .select("master_id,order_id,creation_status,creation_attempted_at,creation_error_code")
          .eq("environment", sandbox ? "test" : "live")
          .in("master_id", visitIds)
          .or(
            "creation_status.in.(uncertain,failed),and(creation_status.eq.created,form_link.is.null)",
          )
      : null,
  ]);
  const withNotes = new Set(noteOrders?.data?.map(({ id }) => id));
  const visitIssues = new Map(
    (visits?.data ?? [])
      .filter(
        (visit) => visit.order_id && visit.master_id === belugaMasterIdForReference(visit.order_id),
      )
      .map(
        ({ order_id, creation_status, creation_attempted_at, creation_error_code }) =>
          [order_id, { creation_status, creation_attempted_at, creation_error_code }] as const,
      ),
  );
  return {
    orders: orders.map((order) => ({
      ...order,
      hasNotes: noteOrders?.data ? withNotes.has(order.id) : null,
      visitIssue: visitIssues.get(order.id) ?? null,
    })),
    hasNextPage: (rows?.length ?? 0) > PAGE_SIZE,
    canManageNotes,
    canExport,
    canExportTransactions: canExport && mode === (sandbox ? "test" : "live"),
    sandboxAvailable,
    liveRefunds,
    visitDiagnosticsUnavailable: Boolean(visits?.error),
  };
}
