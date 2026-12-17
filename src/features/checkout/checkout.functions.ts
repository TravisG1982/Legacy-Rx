import { createMiddleware, createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { MEDS, MED_KEYS, isMedKey } from "@/features/catalog/legacyrx-data";
import { brandedMonthlyPriceCents, stripePriceCents } from "@/features/catalog/branded-pricing";
import { checkoutOfferId } from "./checkout-offer";

const orderInput = z.object({ orderId: z.string().uuid() });
const checkoutInput = z.object({
  med: z.enum(MED_KEYS),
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
    const { belugaCheckoutOffer, brandedProviderOffer, validateCheckoutIntake } =
      await import("./beluga-checkout.server");
    const { readBrandedCheckoutQuote } = await import("./stripe-order-checkout.server");
    if (context.viewer && context.viewer.email !== data.email) {
      throw new Error("Use the same email for your assessment and account.");
    }
    const offer = belugaCheckoutOffer(context.mode, data.med, data.plan, data.offerId);
    if (!offer) throw new Error("This plan is unavailable.");
    if (offer.priceId) {
      await validateCheckoutIntake(context.mode, data.med, data.plan, data.email, offer);
      return readBrandedCheckoutQuote({
        med: data.med,
        email: data.email,
        mode: context.mode,
        offer: brandedProviderOffer.parse(offer),
        userId: context.viewer?.id ?? null,
      });
    }
    const product = MEDS[data.med];
    const plan = product.plans.find(({ id }) => id === data.plan);
    if (!plan) throw new Error("This plan is unavailable.");
    return { amountCents: Math.round(plan.total * 100), productName: product.name, offerKey: null };
  });

export const startCheckout = createServerFn({ method: "POST" })
  .middleware([checkoutAccess])
  .validator(
    customerCheckout.extend({
      quotedAmount: stripePriceCents.optional(),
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
      brandedOfferKey,
      brandedProviderOffer,
      OfferUnavailableInState,
      providerOffer,
      validateCheckoutIntake,
    } = await import("./beluga-checkout.server");
    if (context.viewer && context.viewer.email !== data.email) {
      throw new Error("Use the same email for your assessment and account.");
    }
    try {
      const { med, plan, email, offerId, quotedAmount, quotedOffer } = data;
      const offer = belugaCheckoutOffer(context.mode, med, plan, offerId);
      if (!offer) throw new Error("This plan is unavailable.");
      const brandedOffer = offer.priceId ? brandedProviderOffer.parse(offer) : null;
      if ((quotedOffer ?? null) !== (brandedOffer ? brandedOfferKey(brandedOffer) : null)) {
        throw new CheckoutQuoteChanged();
      }
      await validateCheckoutIntake(context.mode, med, plan, email, offer);
      const branded = brandedOffer
        ? { offer: brandedOffer, expectedAmount: brandedMonthlyPriceCents.parse(quotedAmount) }
        : undefined;
      return {
        url: await startStripeOrderCheckout(await activeStripeCheckout(context.mode), {
          med,
          plan,
          email,
          branded,
          legacyOffer: branded ? undefined : providerOffer.parse(offer),
          quotedAmount,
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
    const {
      AssessmentRequired,
      BrandedOrderReviewRequired,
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
        belugaCheckoutIntake(
          mode,
          medication,
          plan,
          email,
          payment.checkout_offer == null
            ? undefined
            : checkoutOfferSnapshot.parse(payment.checkout_offer),
        ),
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
      if (error instanceof BrandedOrderReviewRequired) return { state: "review" as const };
      throw new Error("Could not open the medical form. Please check this same order again.");
    }
  });
