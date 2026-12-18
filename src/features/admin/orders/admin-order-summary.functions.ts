import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { ReportPeriod } from "./report-period";

const periodSchema = z
  .object({ from: z.string().date(), through: z.string().date() })
  .refine(({ from, through }) => from <= through);

const count = z.number().int().nonnegative();
const summarySchema = z.object({
  orders: count,
  stripePaid: count,
  stripeUnpaid: count,
  stripeAwaitingPayment: count,
  intakeUnconfirmed: count,
  intakesAwaitingOutcome: count,
  approved: count,
  referred: count,
  canceled: count,
  awaitingFulfillment: count,
  inFulfillment: count,
  shipped: count,
  delivered: count,
  deliveryFailed: count,
  grossCents: count,
  netCents: z.number().int(),
  refundedCents: count,
  refunds: count,
});

export const getAdminOrderSummary = createServerFn({ method: "POST" })
  .validator((input: ReportPeriod) => input)
  .handler(async ({ data }) => {
    const { setResponseHeader } = await import("@tanstack/react-start/server");
    const { requireAdminAccess, validateAdminInput, auditAdminAction } =
      await import("@/features/admin/admin-access.server");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    setResponseHeader("Cache-Control", "no-store");
    const { userId } = await requireAdminAccess("view_orders", "view_order_summary", "order");
    const { from, through } = await validateAdminInput(
      userId,
      "view_order_summary",
      "order",
      data,
      periodSchema.parse,
    );
    const { data: row, error } = await supabaseAdmin.rpc("admin_order_summary", {
      p_from: from,
      p_through: through,
    });
    const summary = summarySchema.safeParse(row);
    await auditAdminAction(
      userId,
      "view_order_summary",
      "order",
      null,
      error || !summary.success ? "failure" : "success",
    );
    if (error || !summary.success) throw new Error("Could not load the order summary.");
    return summary.data;
  });
