import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

const orderInput = z.object({ orderId: z.string().uuid() });
const cents = z.number().int().min(0).max(2_147_483_647);
const refundInput = orderInput.extend({
  requestId: z.string().uuid(),
  amountCents: cents.refine((amount) => amount > 0),
  expectedAvailableCents: cents,
});

const closeInput = orderInput.extend({
  requestId: z.string().uuid(),
  reviewedInStripe: z.literal(true),
});

const cancelInput = orderInput.extend({ confirmed: z.literal(true) });

export const getAdminSandboxRefund = createServerFn({ method: "POST" })
  .validator((input: z.input<typeof orderInput>) => input)
  .handler(async ({ data }) => {
    const { setResponseHeader } = await import("@tanstack/react-start/server");
    const { requireAdminAccess, validateAdminInput, auditAdminAction } =
      await import("@/features/admin/admin-access.server");
    const { stripeWebhookConnection } = await import("@/features/checkout/stripe-checkout-config.server");
    const { loadAdminSandboxRefundPayment } = await import("@/features/checkout/stripe-order-refunds.server");
    const { belugaApiConfigured } = await import("@/integrations/beluga/beluga-api.server");
    setResponseHeader("Cache-Control", "no-store");
    const { userId } = await requireAdminAccess(
      "manage_order_refunds",
      "view_sandbox_refund",
      "order",
    );
    const { orderId } = await validateAdminInput(
      userId,
      "view_sandbox_refund",
      "order",
      data,
      orderInput.parse,
    );
    const connection = stripeWebhookConnection();
    if (connection?.mode !== "test") throw new Error("Stripe Sandbox is unavailable.");
    const payment = await loadAdminSandboxRefundPayment(
      orderId,
      await connection.accountId(),
    ).catch(() => null);
    await auditAdminAction(
      userId,
      "view_sandbox_refund",
      "order",
      orderId,
      payment ? "success" : "failure",
    );
    if (!payment) throw new Error("Stripe Sandbox payment unavailable.");
    const cancellation =
      payment.cancellation === "ready" && !belugaApiConfigured("test")
        ? "unavailable"
        : payment.cancellation;
    return { ...payment, cancellation };
  });

export const cancelAdminSandboxOrder = createServerFn({ method: "POST" })
  .validator((input: z.input<typeof cancelInput>) => input)
  .handler(async ({ data }) => {
    const { setResponseHeader } = await import("@tanstack/react-start/server");
    const { requireAdminAccess, validateAdminInput, auditAdminAction } =
      await import("@/features/admin/admin-access.server");
    const { stripeWebhookConnection } = await import("@/features/checkout/stripe-checkout-config.server");
    const { cancelSandboxOrder } = await import("@/features/checkout/sandbox-order-cancellation.server");
    setResponseHeader("Cache-Control", "no-store");
    const action = "cancel_sandbox_order";
    const actor = await requireAdminAccess("manage_order_refunds", action, "order");
    const { orderId } = await validateAdminInput(
      actor.userId,
      action,
      "order",
      data,
      cancelInput.parse,
    );
    try {
      const connection = stripeWebhookConnection();
      if (connection?.mode !== "test") throw new Error("Stripe Sandbox is unavailable.");
      return await cancelSandboxOrder(
        {
          stripe: connection.stripe,
          mode: connection.mode,
          accountId: await connection.accountId(),
        },
        { orderId, actorId: actor.userId },
      );
    } catch {
      await auditAdminAction(actor.userId, action, "order", orderId, "failure");
      throw new Error(
        "Could not verify the cancellation or refund. Reload the Sandbox payment details.",
      );
    }
  });

export const resumeAdminSandboxFullRefund = createServerFn({ method: "POST" })
  .validator((input: z.input<typeof orderInput>) => input)
  .handler(async ({ data }) => {
    const { setResponseHeader } = await import("@tanstack/react-start/server");
    const { requireAdminAccess, validateAdminInput, auditAdminAction } =
      await import("@/features/admin/admin-access.server");
    const { stripeWebhookConnection } =
      await import("@/features/checkout/stripe-checkout-config.server");
    const { loadAdminSandboxRefundPayment, refundStripeOrder } =
      await import("@/features/checkout/stripe-order-refunds.server");
    setResponseHeader("Cache-Control", "no-store");
    const action = "resume_sandbox_full_refund";
    const { userId } = await requireAdminAccess("manage_order_refunds", action, "order");
    const { orderId } = await validateAdminInput(userId, action, "order", data, orderInput.parse);
    try {
      const connection = stripeWebhookConnection();
      if (connection?.mode !== "test") throw new Error("Stripe Sandbox is unavailable.");
      const accountId = await connection.accountId();
      const payment = await loadAdminSandboxRefundPayment(orderId, accountId);
      if (!payment.canResumeEarlierFullRefund) throw new Error("No prior full refund is pending.");
      const status = await refundStripeOrder(
        { stripe: connection.stripe, mode: connection.mode, accountId },
        orderId,
      );
      await auditAdminAction(
        userId,
        action,
        "order",
        orderId,
        status === "failed" ? "failure" : "success",
      );
      return status;
    } catch {
      await auditAdminAction(userId, action, "order", orderId, "failure");
      throw new Error("Could not verify the previous refund. Check the Stripe Sandbox Dashboard.");
    }
  });

export const closeAdminSandboxRefund = createServerFn({ method: "POST" })
  .validator((input: z.input<typeof closeInput>) => input)
  .handler(async ({ data }) => {
    const { setResponseHeader } = await import("@tanstack/react-start/server");
    const { requireAdminAccess, validateAdminInput, auditAdminAction } =
      await import("@/features/admin/admin-access.server");
    const { stripeWebhookConnection } = await import("@/features/checkout/stripe-checkout-config.server");
    const { closeReviewedSandboxRefund } = await import("@/features/checkout/stripe-order-refunds.server");
    setResponseHeader("Cache-Control", "no-store");
    const action = "close_sandbox_refund_request";
    const { userId } = await requireAdminAccess("manage_order_refunds", action, "order");
    const { orderId, requestId } = await validateAdminInput(
      userId,
      action,
      "order",
      data,
      closeInput.parse,
    );
    try {
      const connection = stripeWebhookConnection();
      if (connection?.mode !== "test") throw new Error("Stripe Sandbox is unavailable.");
      return await closeReviewedSandboxRefund(
        {
          stripe: connection.stripe,
          mode: connection.mode,
          accountId: await connection.accountId(),
        },
        { actorId: userId, orderId, requestId },
      );
    } catch {
      await auditAdminAction(userId, action, "order", orderId, "failure");
      throw new Error(
        "Could not reconcile the refund. Refresh the refund details and review it in Stripe.",
      );
    }
  });

export const submitAdminSandboxRefund = createServerFn({ method: "POST" })
  .validator((input: z.input<typeof refundInput>) => input)
  .handler(async ({ data }) => {
    const { setResponseHeader } = await import("@tanstack/react-start/server");
    const { requireAdminAccess, validateAdminInput, auditAdminAction } =
      await import("@/features/admin/admin-access.server");
    const { stripeWebhookConnection } = await import("@/features/checkout/stripe-checkout-config.server");
    const { refundSandboxOrder } = await import("@/features/checkout/stripe-order-refunds.server");
    setResponseHeader("Cache-Control", "no-store");
    const { userId } = await requireAdminAccess(
      "manage_order_refunds",
      "request_sandbox_refund",
      "order",
    );
    const input = await validateAdminInput(
      userId,
      "request_sandbox_refund",
      "order",
      data,
      refundInput.parse,
    );
    try {
      const connection = stripeWebhookConnection();
      if (connection?.mode !== "test") throw new Error("Stripe Sandbox is unavailable.");
      return await refundSandboxOrder(
        {
          stripe: connection.stripe,
          mode: connection.mode,
          accountId: await connection.accountId(),
        },
        { ...input, actorId: userId },
      );
    } catch {
      await auditAdminAction(userId, "submit_sandbox_refund", "order", input.orderId, "failure");
      throw new Error(
        "Refund status could not be confirmed. Reload the refund panel to check or resume the request.",
      );
    }
  });
