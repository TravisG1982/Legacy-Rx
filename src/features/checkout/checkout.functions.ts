import { createMiddleware, createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { checkoutMed, isCheckoutMed } from "@/features/catalog/checkout-med";
import { checkoutReview } from "./refund-policy";
import type { VisitReconciliation } from "@/integrations/beluga/beluga-visits.server";
import { checkoutOfferId } from "./checkout-offer";
import type { StripeCheckoutProgress } from "./stripe-order-checkout.server";

const orderInput = z.object({ orderId: z.string().uuid() });
const checkoutInput = z.object({
  med: checkoutMed,
  plan: z.enum(["1", "3", "6", "12"]),
  offerId: checkoutOfferId.optional(),
});
const customerCheckout = checkoutInput.extend({
  email: z.string().trim().email().max(255).toLowerCase(),
});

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
    const offer = mode && belugaCheckoutOffer(mode, data.med, data.plan, data.offerId);
    if (!offer) return { mode, available: false };
    if (!offer.priceId) return { mode, available: true };
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: price, error } = await supabaseAdmin
      .from("branded_monthly_prices")
      .select("id")
      .eq("id", offer.priceId)
      .maybeSingle();
    if (error) throw new Error("Could not check checkout availability.");
    return { mode, available: Boolean(price) };
  });

export const getCheckoutAccessMode = createServerFn({ method: "POST" })
  .middleware([checkoutAccess])
  .handler(({ context }) => context.mode);

export const getCheckoutQuote = createServerFn({ method: "POST" })
  .middleware([checkoutAccess])
  .validator(customerCheckout)
  .handler(async ({ data, context }) => {
    const { belugaCheckoutOffer, brandedProviderOffer, belugaCheckoutIntake } =
      await import("./beluga-checkout.server");
    const { legacyCheckoutPrice, readBrandedCheckoutQuote } =
      await import("./stripe-order-checkout.server");
    if (context.viewer && context.viewer.email !== data.email) {
      throw new Error("Use the same email for your assessment and account.");
    }
    const offer = belugaCheckoutOffer(context.mode, data.med, data.plan, data.offerId);
    if (!offer) throw new Error("This plan is unavailable.");
    if (offer.priceId) {
      await belugaCheckoutIntake(context.mode, data.med, data.plan, data.email, offer);
      return readBrandedCheckoutQuote({
        med: data.med,
        email: data.email,
        mode: context.mode,
        offer: brandedProviderOffer.parse(offer),
        userId: context.viewer?.id ?? null,
      });
    }
    return { ...legacyCheckoutPrice(data.med, data.plan), offerKey: null };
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
    const {
      AssessmentRequired,
      belugaCheckoutOffer,
      checkoutOfferKey,
      brandedProviderOffer,
      OfferUnavailableInState,
      providerOffer,
      belugaCheckoutIntake,
    } = await import("./beluga-checkout.server");
    if (context.viewer && context.viewer.email !== data.email) {
      throw new Error("Use the same email for your assessment and account.");
    }
    try {
      const { med, plan, email, offerId, review, quotedOffer } = data;
      const offer = belugaCheckoutOffer(context.mode, med, plan, offerId);
      if (!offer) throw new Error("This plan is unavailable.");
      await belugaCheckoutIntake(context.mode, med, plan, email, offer);
      const brandedOffer = offer.priceId ? brandedProviderOffer.parse(offer) : null;
      if ((quotedOffer ?? null) !== (brandedOffer ? checkoutOfferKey(brandedOffer) : null)) {
        throw new CheckoutQuoteChanged();
      }
      return {
        url: await startStripeOrderCheckout(await activeStripeCheckout(context.mode), {
          med,
          plan,
          email,
          branded: brandedOffer ?? undefined,
          legacyOffer: brandedOffer ? undefined : providerOffer.parse(offer),
          review,
          userId: context.viewer?.id ?? null,
          resultPath: "/checkout/result",
        }),
      };
    } catch (error) {
      if (error instanceof AssessmentRequired || error instanceof OfferUnavailableInState)
        throw error;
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
