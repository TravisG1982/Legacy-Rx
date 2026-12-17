import { createServerFn } from "@tanstack/react-start";
import { stripeFinancialFilter, type StripeFinancialFilter } from "./stripe-financial-export";

export const exportStripeTransactions = createServerFn({ method: "POST" })
  .validator((input: StripeFinancialFilter) => input)
  .handler(async ({ data }) => {
    const { setResponseHeader } = await import("@tanstack/react-start/server");
    const { requireAdminAccess, validateAdminInput, auditAdminAction } =
      await import("../admin-access.server");
    const { stripeWebhookConnection } =
      await import("@/features/checkout/stripe-checkout-config.server");
    const {
      readStripeTransactionCsv,
      findStripeExportOrders,
      StripeFinancialExportTooLarge,
      StripePayoutReconciliationUnavailable,
    } = await import("./stripe-financial-export.server");
    setResponseHeader("Cache-Control", "no-store");
    const action = "export_stripe_transactions";
    const actor = await requireAdminAccess("export_orders", action, "order");
    const filter = await validateAdminInput(
      actor.userId,
      action,
      "order",
      data,
      stripeFinancialFilter.parse,
    );
    if (filter.sandbox && !actor.permissions.manage_order_refunds) {
      await auditAdminAction(actor.userId, action, "order", null, "denied");
      throw new Error("Stripe Sandbox export access is unavailable.");
    }
    const connection = stripeWebhookConnection();
    const mode = filter.sandbox ? "test" : "live";
    let csv: string;
    try {
      if (!connection || connection.mode !== mode) throw new Error("Stripe export is unavailable.");
      const accountId = await connection.accountId();
      csv = await readStripeTransactionCsv(connection.stripe, filter, (ids) =>
        findStripeExportOrders(accountId, mode, ids),
      );
    } catch (error) {
      await auditAdminAction(actor.userId, action, "order", null, "failure");
      if (error instanceof StripeFinancialExportTooLarge) {
        throw new Error(
          filter.payoutId
            ? "This payout exceeds the export limit. Download its reconciliation report in Stripe."
            : "This report exceeds the export limit. Choose a shorter date range.",
        );
      }
      if (error instanceof StripePayoutReconciliationUnavailable) {
        throw new Error(
          "Use an automatic payout with completed reconciliation in this environment.",
        );
      }
      throw new Error("Could not export Stripe transactions for this environment.");
    }
    await auditAdminAction(actor.userId, action, "order", null, "success");
    return csv;
  });
