import { createMiddleware, createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { isCheckoutMed } from "@/features/catalog/checkout-med";
import { checkoutReview } from "./refund-policy";
import type { VisitReconciliation } from "@/integrations/beluga/beluga-visits.server";
import { checkoutOfferId } from "./checkout-offer";
import type { StripeCheckoutProgress } from "./stripe-order-checkout.server";

const orderInput = z.object({ orderId: z.string().uuid() });
// Only paid-order recovery accepts historical medication identifiers.
const customerCheckout = z.object({
  med: z.literal("branded"),
  plan: z.literal("1"),
  offerId: checkoutOfferId,
  email: z.string().trim().email().max(255).toLowerCase(),
});

const checkoutAccess = createMiddleware({ type: "function" }).server(async ({ next }) => {
  const { setResponseHeader } = await import("@tanstack/react-start/server");
  const { stripeCheckoutMode } = await import("./stripe-checkout-config.server");
  setResponseHeader("Cache-Control", "no-store");
  const mode = stripeCheckoutMode();
  if (!mode) throw new Error("Checkout is unavailable.");
  const { checkoutViewer, isSandboxViewer } = await import("./checkout-viewer.server");
  const viewer = await checkoutViewer();
  if (mode === "test" && !isSandboxViewer(viewer)) {
    throw new Error("Checkout is unavailable for this account.");
  }
  return next({ context: { mode, viewer } });
});

export const getCheckoutQuote = createServerFn({ method: "POST" })
  .middleware([checkoutAccess])
  .validator(customerCheckout)
  .handler(async ({ data, context }) => {
    const { requireMonthlyCheckout } = await import("./beluga-checkout.server");
    const { readBrandedCheckoutQuote } = await import("./stripe-order-checkout.server");
    const offer = await requireMonthlyCheckout(context, data);
    const quote = await readBrandedCheckoutQuote({
      med: data.med,
      email: data.email,
      mode: context.mode,
      offer,
      userId: context.viewer?.id ?? null,
    });
    return { ...quote, sandbox: context.mode === "test" };
  });

export const startCheckout = createServerFn({ method: "POST" })
  .middleware([checkoutAccess])
  .validator(
    customerCheckout.extend({
      review: checkoutReview,
      quotedOffer: z
        .string()
        .regex(/^[a-f0-9]{64}$/)
        .nullable()
        .optional(),
    }),
  )
  .handler(async ({ data, context }) => {
    const { activeStripeCheckout } = await import("./stripe-checkout-config.server");
    const { CheckoutQuoteChanged, startStripeOrderCheckout } =
      await import("./stripe-order-checkout.server");
    const { requireMonthlyCheckout, checkoutOfferKey } = await import("./beluga-checkout.server");
    const branded = await requireMonthlyCheckout(context, data);
    try {
      const { med, plan, email, review, quotedOffer } = data;
      if (quotedOffer !== checkoutOfferKey(branded)) throw new CheckoutQuoteChanged();
      return {
        url: await startStripeOrderCheckout(await activeStripeCheckout(context.mode), {
          med,
          plan,
          email,
          branded,
          review,
          userId: context.viewer?.id ?? null,
          resultPath: "/checkout/result",
        }),
      };
    } catch (error) {
      if (error instanceof CheckoutQuoteChanged) {
        throw new Error(
          "Your checkout offer changed. Refresh this page to review it before paying.",
        );
      }
      throw new Error("Could not open checkout. Please try again.");
    }
  });

function intakeBlocker(progress: StripeCheckoutProgress) {
  if (progress.cancellation_requested) return "cancellation_requested" as const;
  if (
    progress.payment_status !== "paid" ||
    progress.full_refund_requested ||
    progress.refund_status === "pending"
  )
    return "review" as const;
  if (progress.intake_submitted) return "submitted" as const;
  if (progress.consultation_completed || progress.prescription_written) return "review" as const;
  return null;
}

export const readCheckout = createServerFn({ method: "POST" })
  .middleware([checkoutAccess])
  .validator(orderInput)
  .handler(async ({ data, context }) => {
    const { loadCheckoutForViewer, loadStripeCheckoutProgress } =
      await import("./stripe-order-checkout.server");
    const { consultationOpen } = await import("./consultation-booking.server");
    const { hasCurrentRefundPolicy } = await import("./refund-policy.server");
    const payment = await loadCheckoutForViewer(data.orderId, context.mode, context.viewer);
    let progress =
      payment.payment_status === "paid" || payment.payment_status === "refunded"
        ? await loadStripeCheckoutProgress(payment.order_id, context.mode)
        : null;
    let visit: VisitReconciliation = { intake: "unknown", booking: null };
    if (progress && !payment.refund_requested_at && consultationOpen(progress)) {
      const { reconcileBelugaOrderVisit } =
        await import("@/integrations/beluga/beluga-visits.server");
      visit = await reconcileBelugaOrderVisit(
        payment.order_id,
        context.mode,
        progress.intake_submitted,
      );
      // A webhook or refund may have committed while Visit data was in flight.
      progress = await loadStripeCheckoutProgress(payment.order_id, context.mode);
    }
    const paymentStatus = progress?.payment_status ?? payment.payment_status;
    const active = progress !== null && !payment.refund_requested_at && consultationOpen(progress);
    const intakeSubmitted = progress?.intake_submitted || visit.intake === "submitted";
    const intakePending = active && !intakeSubmitted;
    const intakeNeedsReview =
      intakePending && (visit.intake === "retry_exhausted" || visit.intake === "review");
    return {
      mode: context.mode,
      status:
        paymentStatus === "pending"
          ? "pending_payment"
          : paymentStatus === "expired"
            ? "abandoned"
            : paymentStatus,
      orderNumber: payment.order_number,
      reviewAmountCents:
        paymentStatus === "pending" && !hasCurrentRefundPolicy(payment)
          ? payment.amount_cents
          : null,
      refundStatus: progress?.refund_status ?? null,
      refundedAmountCents: progress?.refunded_amount_cents ?? 0,
      refundFailed: progress?.refund_failed ?? false,
      cancellationRequested: progress?.cancellation_requested ?? false,
      intakeSubmitted,
      consultationCompleted: Boolean(progress?.consultation_completed),
      prescriptionWritten: Boolean(progress?.prescription_written),
      intakeNeedsReview,
      canContinueIntake: intakePending && !intakeNeedsReview,
      bookingStatus: active && !intakeNeedsReview ? visit.booking : null,
    };
  });

export const openCheckoutBooking = createServerFn({ method: "POST" })
  .middleware([checkoutAccess])
  .validator(orderInput)
  .handler(async ({ data, context }) => {
    const { loadCheckoutForViewer, loadStripeCheckoutProgress } =
      await import("./stripe-order-checkout.server");
    const { consultationOpen, checkBooking } = await import("./consultation-booking.server");
    const { mode, viewer } = context;
    const payment = await loadCheckoutForViewer(data.orderId, mode, viewer);
    if (payment.payment_status !== "paid" || payment.refund_requested_at) return null;
    const eligible = async () =>
      consultationOpen(await loadStripeCheckoutProgress(payment.order_id, mode));
    if (!(await eligible())) return null;
    const booking = await checkBooking(payment.order_id, mode);
    return booking && (await eligible()) ? booking : null;
  });

export const resumeCheckout = createServerFn({ method: "POST" })
  .middleware([checkoutAccess])
  .validator(orderInput.extend({ review: checkoutReview.optional() }))
  .handler(async ({ data, context }) => {
    const { activeStripeCheckout } = await import("./stripe-checkout-config.server");
    const { AssessmentRequired, OfferUnavailableInState } =
      await import("./beluga-checkout.server");
    const { loadCheckoutForViewer, openStripeOrderCheckout, CheckoutQuoteChanged } =
      await import("./stripe-order-checkout.server");
    const payment = await loadCheckoutForViewer(data.orderId, context.mode, context.viewer);
    try {
      return {
        url: await openStripeOrderCheckout(
          await activeStripeCheckout(context.mode),
          payment,
          context.viewer?.email,
          data.review,
        ),
      };
    } catch (error) {
      if (error instanceof OfferUnavailableInState) throw error;
      if (error instanceof AssessmentRequired || error instanceof CheckoutQuoteChanged)
        throw new Error(
          "We couldn't verify the original offer. Contact support with your order number.",
        );
      throw new Error("Could not resume checkout. Try the same order again.");
    }
  });

export const openCheckoutIntake = createServerFn({ method: "POST" })
  .middleware([checkoutAccess])
  .validator(orderInput)
  .handler(async ({ data, context }) => {
    const { loadCheckoutForViewer, loadStripeCheckoutProgress } =
      await import("./stripe-order-checkout.server");
    const {
      AssessmentRequired,
      BrandedOrderReviewRequired,
      OfferUnavailableInState,
      belugaCheckoutIntake,
      checkoutOfferSnapshot,
    } = await import("./beluga-checkout.server");
    const { continueBelugaOrderVisit } = await import("@/integrations/beluga/beluga-visits.server");
    const { mode, viewer } = context;
    const payment = await loadCheckoutForViewer(data.orderId, mode, viewer);
    const email = mode === "test" ? viewer?.email : payment.email;
    const { medication, plan_id: plan } = payment;
    if (
      payment.payment_status !== "paid" ||
      payment.refund_requested_at ||
      !isCheckoutMed(medication) ||
      !plan ||
      !email
    )
      throw new Error("The form is unavailable for this order.");

    try {
      const checkIntake = async () =>
        intakeBlocker(await loadStripeCheckoutProgress(payment.order_id, mode));
      const initialBlocker = await checkIntake();
      if (initialBlocker) return { state: initialBlocker };
      const visit = await continueBelugaOrderVisit(payment.order_id, mode, async () => {
        const saved = checkoutOfferSnapshot.nullish().safeParse(payment.checkout_offer);
        if (!saved.success) throw new BrandedOrderReviewRequired();
        const input = await belugaCheckoutIntake(
          mode,
          medication,
          plan,
          email,
          saved.data ?? undefined,
        );
        // A retry can follow a slow Visit not found response. Check the order
        // again before sending any patient details to Beluga.
        if (await checkIntake()) throw new Error("The form is unavailable for this order.");
        return input;
      }).catch((error: unknown) => ({ error }));
      // Even a failed visit request can race with a successful submission.
      const currentBlocker = await checkIntake();
      if (currentBlocker) return { state: currentBlocker };
      if ("error" in visit) throw visit.error;
      if (visit.intakeSubmitted) return { state: "submitted" as const };
      if (visit.status === "created" && visit.formLink) {
        if (visit.hasBookingStep) return { state: "sync" as const, url: visit.formLink };
        return { state: "ready" as const, url: visit.formLink };
      }
      if (visit.status === "retry_exhausted") return { state: "retry_exhausted" as const };
      // Without a verified link, a timeout may still have created the visit.
      if (visit.status === "uncertain") return { state: "pending" as const };
      return { state: "review" as const };
    } catch (error) {
      if (error instanceof AssessmentRequired) {
        return { state: "assessment_required" as const, med: medication };
      }
      if (error instanceof BrandedOrderReviewRequired || error instanceof OfferUnavailableInState)
        return { state: "review" as const };
      throw new Error("Could not open the medical form. Please check this same order again.");
    }
  });
