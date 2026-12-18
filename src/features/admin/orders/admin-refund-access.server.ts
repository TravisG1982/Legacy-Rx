import { setResponseHeader } from "@tanstack/react-start/server";
import {
  auditAdminAction,
  requireAdminAccess,
  validateAdminInput,
} from "@/features/admin/admin-access.server";
import { adminRefundAccount } from "@/features/checkout/refund-access.server";
import type { StripePaymentAccount } from "@/features/checkout/stripe-order-checkout.server";

export async function withRefundAccess<T extends { orderId: string }, R>(
  action: string,
  data: unknown,
  parse: (input: unknown) => T,
  run: (account: StripePaymentAccount, input: T, actorId: string) => Promise<R>,
) {
  setResponseHeader("Cache-Control", "no-store");
  const { userId, role } = await requireAdminAccess("manage_order_refunds", action, "order");
  const input = await validateAdminInput(userId, action, "order", data, parse);
  try {
    const account = await adminRefundAccount(role);
    if (!account) throw new Error("No payment access.");
    const result = await run(account, input, userId);
    // Write operations audit the claim atomically in SQL.
    if (action === "view_order_refund" || action === "resume_sandbox_full_refund")
      await auditAdminAction(
        userId,
        action,
        "order",
        input.orderId,
        result === "failed" ? "failure" : "success",
      );
    return result;
  } catch {
    await auditAdminAction(userId, action, "order", input.orderId, "failure");
    throw new Error(
      "Payment action could not be verified. Reload the order and check Stripe before retrying.",
    );
  }
}
