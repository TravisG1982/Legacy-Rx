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

export const getAdminOrderRefund = createServerFn({ method: "POST" })
  .validator((input: z.input<typeof orderInput>) => input)
  .handler(async ({ data }) => {
    const { withRefundAccess } = await import("./admin-refund-access.server");
    const { loadAdminRefundPayment } =
      await import("@/features/checkout/stripe-order-refunds.server");
    const { belugaApiConfigured } = await import("@/integrations/beluga/beluga-api.server");
    return withRefundAccess(
      "view_order_refund",
      data,
      orderInput.parse,
      async (account, { orderId }) => {
        const payment = await loadAdminRefundPayment(orderId, account.accountId, account.mode);
        const cancellation =
          payment.cancellation === "ready" && !belugaApiConfigured(account.mode)
            ? "unavailable"
            : payment.cancellation;
        return { ...payment, cancellation, mode: account.mode };
      },
    );
  });

export const cancelAdminOrder = createServerFn({ method: "POST" })
  .validator((input: z.input<typeof cancelInput>) => input)
  .handler(async ({ data }) => {
    const { withRefundAccess } = await import("./admin-refund-access.server");
    const { cancelOrderVisit } = await import("@/features/checkout/order-cancellation.server");
    return withRefundAccess(
      "cancel_order",
      data,
      cancelInput.parse,
      (account, { orderId }, actorId) => cancelOrderVisit(account, { orderId, actorId }),
    );
  });

export const resumeAdminSandboxFullRefund = createServerFn({ method: "POST" })
  .validator((input: z.input<typeof orderInput>) => input)
  .handler(async ({ data }) => {
    const { withRefundAccess } = await import("./admin-refund-access.server");
    const { loadAdminRefundPayment, refundStripeOrder } =
      await import("@/features/checkout/stripe-order-refunds.server");
    return withRefundAccess(
      "resume_sandbox_full_refund",
      data,
      orderInput.parse,
      async (account, { orderId }) => {
        if (account.mode !== "test") throw new Error("Legacy recovery is Sandbox only.");
        const payment = await loadAdminRefundPayment(orderId, account.accountId, account.mode);
        if (!payment.canResumeEarlierFullRefund)
          throw new Error("No prior full refund is pending.");
        return refundStripeOrder(account, orderId);
      },
    );
  });

export const closeAdminOrderRefund = createServerFn({ method: "POST" })
  .validator((input: z.input<typeof closeInput>) => input)
  .handler(async ({ data }) => {
    const { withRefundAccess } = await import("./admin-refund-access.server");
    const { closeReviewedRefund } = await import("@/features/checkout/stripe-order-refunds.server");
    return withRefundAccess(
      "close_order_refund_request",
      data,
      closeInput.parse,
      (account, { orderId, requestId }, actorId) =>
        closeReviewedRefund(account, { actorId, orderId, requestId }),
    );
  });

export const submitAdminOrderRefund = createServerFn({ method: "POST" })
  .validator((input: z.input<typeof refundInput>) => input)
  .handler(async ({ data }) => {
    const { withRefundAccess } = await import("./admin-refund-access.server");
    const { refundOrderManually } = await import("@/features/checkout/stripe-order-refunds.server");
    return withRefundAccess(
      "request_order_refund",
      data,
      refundInput.parse,
      (account, input, actorId) => refundOrderManually(account, { ...input, actorId }),
    );
  });

export const releaseAdminAuthorization = createServerFn({ method: "POST" })
  .validator((input: z.input<typeof cancelInput>) => input)
  .handler(async ({ data }) => {
    const { withRefundAccess } = await import("./admin-refund-access.server");
    const { reconcileAuthorization } =
      await import("@/features/checkout/stripe-authorization.server");
    return withRefundAccess(
      "release_authorization",
      data,
      cancelInput.parse,
      (account, { orderId }, actorId) => reconcileAuthorization(account, orderId, actorId),
    );
  });
