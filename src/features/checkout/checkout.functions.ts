import { createMiddleware, createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { MED_KEYS, isMedKey } from "@/features/catalog/legacyrx-data";

const orderInput = z.object({ orderId: z.string().uuid() });
const checkoutInput = z.object({ med: z.enum(MED_KEYS), plan: z.enum(["1", "3", "6", "12"]) });

const checkoutAccess = createMiddleware({ type: "function" }).server(async ({ next }) => {
  const { getRequest, setResponseHeader } = await import("@tanstack/react-start/server");
  const { stripeCheckoutMode } = await import("./stripe-checkout-config.server");
  setResponseHeader("Cache-Control", "no-store");
  const mode = stripeCheckoutMode();
  if (!mode) throw new Error("Checkout is unavailable.");
  const auth = getRequest().headers.get("authorization");
  let viewer: { id: string; email: string } | null = null;
  if (auth) {
    const token = /^Bearer (\S+)$/i.exec(auth)?.[1];
    if (!token) throw new Error("Sign in with a verified email to continue.");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data, error } = await supabaseAdmin.auth.getUser(token);
    const user = data.user;
    const email = user?.email?.trim().toLowerCase();
    if (error || !user?.email_confirmed_at || !email)
      throw new Error("Sign in with a verified email to continue.");
    viewer = { id: user.id, email };
  }
  if (
    mode === "test" &&
    (!viewer || viewer.email !== process.env.STRIPE_TEST_ALLOWED_EMAIL?.trim().toLowerCase())
  ) {
    throw new Error("Checkout is unavailable for this account.");
  }
  return next({ context: { mode, viewer } });
});

export const getCheckoutMode = createServerFn({ method: "POST" })
  .validator(checkoutInput)
  .handler(async ({ data }) => {
    const { stripeCheckoutMode } = await import("./stripe-checkout-config.server");
    const { belugaCheckoutOffer } = await import("./beluga-checkout.server");
    const mode = stripeCheckoutMode();
    return {
      mode,
      available: mode !== null && belugaCheckoutOffer(mode, data.med, data.plan) !== null,
    };
  });

export const getCheckoutAccessMode = createServerFn({ method: "POST" })
  .middleware([checkoutAccess])
  .handler(({ context }) => context.mode);

export const startCheckout = createServerFn({ method: "POST" })
  .middleware([checkoutAccess])
  .validator(checkoutInput.extend({ email: z.string().trim().email().max(255).toLowerCase() }))
  .handler(async ({ data, context }) => {
    const { activeStripeCheckout } = await import("./stripe-checkout-config.server");
    const { startStripeOrderCheckout } = await import("./stripe-order-checkout.server");
    const { AssessmentRequired, belugaCheckoutIntake } = await import("./beluga-checkout.server");
    if (context.viewer && context.viewer.email !== data.email) {
      throw new Error("Use the same email for your assessment and account.");
    }
    try {
      await belugaCheckoutIntake(context.mode, data.med, data.plan, data.email);
      return {
        url: await startStripeOrderCheckout(await activeStripeCheckout(context.mode), {
          ...data,
          userId: context.viewer?.id ?? null,
          resultPath: "/checkout/result",
        }),
      };
    } catch (error) {
      if (error instanceof AssessmentRequired) throw error;
      throw new Error("Could not open checkout. Please try again.");
    }
  });

export const readCheckout = createServerFn({ method: "POST" })
  .middleware([checkoutAccess])
  .validator(orderInput)
  .handler(async ({ data, context }) => {
    const { loadCheckoutForViewer, loadStripeCheckoutProgress } =
      await import("./stripe-order-checkout.server");
    const payment = await loadCheckoutForViewer(data.orderId, context.mode, context.viewer);
    const progress =
      payment.payment_status === "paid" || payment.payment_status === "refunded"
        ? await loadStripeCheckoutProgress(payment.order_id, context.mode)
        : null;
    const paymentStatus = progress?.payment_status ?? payment.payment_status;
    const refundStatus = progress?.refund_status ?? null;
    const refundedAmountCents = progress?.refunded_amount_cents ?? 0;
    const cancellationRequested = progress?.cancellation_requested ?? false;
    const fullRefundInProgress = payment.refund_requested_at && payment.refund_status !== "failed";
    const sandboxFullRefundAvailable =
      context.mode === "test" &&
      paymentStatus === "paid" &&
      refundedAmountCents === 0 &&
      !progress?.cancellation_review_required &&
      (refundStatus === null || (refundStatus === "pending" && Boolean(fullRefundInProgress)));
    return {
      mode: context.mode,
      status:
        paymentStatus === "pending"
          ? "pending_payment"
          : paymentStatus === "expired"
            ? "abandoned"
            : paymentStatus,
      orderNumber: payment.order_number,
      refundStatus,
      refundedAmountCents,
      refundFailed: progress?.refund_failed ?? false,
      cancellationRequested,
      canContinueIntake:
        paymentStatus === "paid" &&
        !payment.refund_requested_at &&
        !cancellationRequested &&
        refundStatus !== "pending",
      sandboxFullRefundAvailable,
    };
  });

export const resumeCheckout = createServerFn({ method: "POST" })
  .middleware([checkoutAccess])
  .validator(orderInput)
  .handler(async ({ data, context }) => {
    const { activeStripeCheckout } = await import("./stripe-checkout-config.server");
    const { loadCheckoutForViewer, openStripeOrderCheckout } =
      await import("./stripe-order-checkout.server");
    const payment = await loadCheckoutForViewer(data.orderId, context.mode, context.viewer);
    try {
      return {
        url: await openStripeOrderCheckout(await activeStripeCheckout(context.mode), payment),
      };
    } catch {
      throw new Error("Could not resume checkout. Try the same order again.");
    }
  });

export const openCheckoutIntake = createServerFn({ method: "POST" })
  .middleware([checkoutAccess])
  .validator(orderInput)
  .handler(async ({ data, context }) => {
    const { loadCheckoutForViewer, loadStripeCheckoutProgress } =
      await import("./stripe-order-checkout.server");
    const { AssessmentRequired, belugaCheckoutIntake } = await import("./beluga-checkout.server");
    const { continueBelugaOrderVisit } = await import("@/integrations/beluga/beluga-visits.server");
    const { mode, viewer } = context;
    const payment = await loadCheckoutForViewer(data.orderId, mode, viewer);
    const email = mode === "test" ? viewer?.email : payment.email;
    const { medication, plan_id: plan } = payment;
    if (
      payment.payment_status !== "paid" ||
      payment.refund_requested_at ||
      !isMedKey(medication) ||
      !plan ||
      !email
    )
      throw new Error("The form is unavailable for this order.");

    try {
      const progress = await loadStripeCheckoutProgress(payment.order_id, mode);
      if (progress.cancellation_requested) {
        return { state: "cancellation_requested" as const };
      }
      if (progress.payment_status !== "paid" || progress.refund_status === "pending") {
        return { state: "review" as const };
      }
      const visit = await continueBelugaOrderVisit(payment.order_id, mode, () =>
        belugaCheckoutIntake(mode, medication, plan, email),
      );
      if (visit.status === "created" && visit.formLink)
        return { state: "ready" as const, url: visit.formLink };
      // Without a verified link, a timeout may still have created the visit.
      if (visit.status === "uncertain") return { state: "pending" as const };
      return { state: "review" as const };
    } catch (error) {
      if (error instanceof AssessmentRequired) {
        return { state: "assessment_required" as const, med: medication };
      }
      throw new Error("Could not open the medical form. Please check this same order again.");
    }
  });

export const requestSandboxRefund = createServerFn({ method: "POST" })
  .middleware([checkoutAccess])
  .validator(orderInput)
  .handler(async ({ data, context }) => {
    if (context.mode !== "test") throw new Error("Refund is unavailable for this order.");
    const { activeStripeCheckout } = await import("./stripe-checkout-config.server");
    const { loadCheckoutForViewer } = await import("./stripe-order-checkout.server");
    const { refundStripeOrder } = await import("./stripe-order-refunds.server");
    const payment = await loadCheckoutForViewer(data.orderId, context.mode, context.viewer);
    try {
      await refundStripeOrder(await activeStripeCheckout(context.mode), payment.order_id);
    } catch {
      throw new Error("Could not confirm the refund. Check the same order again.");
    }
  });
