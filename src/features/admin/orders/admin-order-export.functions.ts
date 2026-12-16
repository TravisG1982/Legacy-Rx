import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { ORDER_FILTERS, orderStatusLabel } from "@/features/orders/order-progress";

const [allStatuses, ...orderStatuses] = ORDER_FILTERS;
const exportRequest = z
  .object({
    from: z.string().date(),
    through: z.string().date(),
    status: z.enum([allStatuses[0], ...orderStatuses.map(([value]) => value)]),
  })
  .refine(({ from, through }) => from <= through);

export type OrderExportFilter = z.input<typeof exportRequest>;

const rowsSchema = z.array(
  z.object({
    order_number: z.string(),
    order_date: z.string(),
    product_name: z.string(),
    total: z.number(),
    status: z.string(),
    payment_status: z.string().nullable(),
    consultation_completed: z.boolean(),
    visit_outcome: z.string().nullable(),
    fulfillment_status: z.string().nullable(),
    refunded_amount_cents: z.number().nullable(),
    refund_status: z.string().nullable(),
    refund_failed: z.boolean(),
  }),
);

const columns = [
  "Order number",
  "Order date (UTC)",
  "Product",
  "Order amount (USD)",
  "Order status",
  "Payment status",
  "Consultation status",
  "Fulfillment status",
  "Tracking status",
  "Refund amount (USD)",
  "Refund status",
  "Refund attempt failed",
];

function csvCell(value: string) {
  // Spreadsheet apps can interpret a quoted cell as a formula.
  const safe = /^[\s\uFEFF]*[=+\-@]|^[\t\r\n]/.test(value) ? "'" + value : value;
  return `"${safe.replaceAll('"', '""')}"`;
}

export const exportAdminOrders = createServerFn({ method: "POST" })
  .validator((input: OrderExportFilter) => input)
  .handler(async ({ data }) => {
    const { setResponseHeader } = await import("@tanstack/react-start/server");
    const { requireAdminAccess, validateAdminInput, auditAdminAction } =
      await import("@/features/admin/admin-access.server");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    setResponseHeader("Cache-Control", "no-store");
    const actor = await requireAdminAccess("export_orders", "export_orders", "order");
    const { from, through, status } = await validateAdminInput(
      actor.userId,
      "export_orders",
      "order",
      data,
      exportRequest.parse,
    );
    const { data: rawRows, error } = await supabaseAdmin.rpc("export_admin_orders", {
      p_from: from,
      p_through: through,
      p_status: status,
    });
    const rows = rowsSchema.safeParse(rawRows);
    const tooLarge = rows.success && rows.data.length > 5000;
    await auditAdminAction(
      actor.userId,
      "export_orders",
      "order",
      null,
      error || !rows.success || tooLarge ? "failure" : "success",
    );
    if (error || !rows.success) throw new Error("Could not export orders.");
    if (tooLarge)
      throw new Error("The export has more than 5,000 orders. Choose a shorter date range.");

    return [
      columns,
      ...rows.data.map((row) => [
        row.order_number,
        new Date(row.order_date).toISOString(),
        row.product_name,
        row.total.toFixed(2),
        orderStatusLabel(row.status),
        row.payment_status ?? "Unavailable",
        row.visit_outcome === "review"
          ? "Needs review"
          : row.visit_outcome === "referred"
            ? "Not approved"
            : row.visit_outcome === "prescribed"
              ? "Approved"
              : row.consultation_completed
                ? "Completed"
                : "Unconfirmed",
        row.fulfillment_status ? orderStatusLabel(row.fulfillment_status) : "Unavailable",
        "Unavailable",
        row.refunded_amount_cents === null ? "" : (row.refunded_amount_cents / 100).toFixed(2),
        row.refund_status ?? "",
        row.refund_failed ? "Yes" : "",
      ]),
    ]
      .map((row) => row.map(csvCell).join(","))
      .join("\r\n");
  });
