import type Stripe from "stripe";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { assessmentCheckoutKey } from "@/features/assessment/assessment.server";
import { MEDS } from "@/features/catalog/legacyrx-data";
import { isCheckoutMed, type CheckoutMed } from "@/features/catalog/checkout-med";
import type { StripeMode } from "./stripe-checkout-config.server";
import {
  AssessmentRequired,
  belugaCheckoutOffer,
  checkoutOfferKey,
  brandedProviderOffer,
  checkoutOfferSnapshot,
  belugaCheckoutIntake,
  type BrandedProviderOffer,
  type ProviderOffer,
} from "./beluga-checkout.server";
import { checkoutAssessmentRequired } from "./checkout-offer";
import { checkoutReview, type CheckoutReview } from "./refund-policy";
import { hasCurrentRefundPolicy, recordRefundPolicy } from "./refund-policy.server";

export const CHECKOUT_FLOW = "legacyrx_order_checkout";
// Stripe can prune v1 keys after 24h. Leave a margin for clock skew and request time.
export const STRIPE_WRITE_RETRY_MS = 23 * 60 * 60 * 1000;

export type StripePaymentAccount = { stripe: Stripe; accountId: string; mode: StripeMode };

export async function loadStripeOrderPayment(orderId: string, mode: StripeMode, userId?: string) {
  const query = supabaseAdmin
    .from("stripe_order_checkout")
    .select(
      "order_id,result_url,stripe_account_id,checkout_key,amount_cents,payment_status,refund_requested_at,refund_id,refund_status,checkout_offer,refund_policy_version,refund_policy_accepted_at,consultation_fee_cents,orders!inner(order_number,created_at,user_id,email,medication,plan_id,stripe_session_id,stripe_payment_intent_id)",
    )
    .eq("order_id", orderId)
    .eq("payment_mode", mode);
  if (userId) query.eq("orders.user_id", userId);
  const { data, error } = await query.maybeSingle();
  if (error || !data) throw new Error("Order is unavailable.");
  const { orders, ...payment } = data;
  return { ...orders, ...payment };
}

export type StripeOrderPayment = Awaited<ReturnType<typeof loadStripeOrderPayment>>;
export type StripeCheckoutProgress = Awaited<ReturnType<typeof loadStripeCheckoutProgress>>;

export async function loadStripeCheckoutProgress(orderId: string, mode: StripeMode) {
  const progress = supabaseAdmin
    .from("order_overviews")
    .select(
      "status,payment_status,refund_status,refunded_amount_cents,refund_failed,full_refund_requested,cancellation_requested,intake_submitted,consultation_completed,prescription_written",
    )
    .eq("id", orderId)
    .eq("environment", `stripe_${mode}`)
    .single();
  const cancellation = supabaseAdmin
    .from("beluga_order_cancellations")
    .select("order_id")
    .eq("order_id", orderId)
    .neq("outcome", "resolved")
    .maybeSingle();
  const [{ data, error }, orderCancellation] = await Promise.all([progress, cancellation]);
  if (error || !data?.payment_status || orderCancellation?.error)
    throw new Error("Order status is unavailable.");
  return {
    ...data,
    cancellation_requested: data.cancellation_requested || Boolean(orderCancellation?.data),
  };
}

export async function loadCheckoutForViewer(
  orderId: string,
  mode: StripeMode,
  viewer: { id: string; email: string } | null,
) {
  const payment = await loadStripeOrderPayment(orderId, mode);
  if (mode === "test" && viewer && payment.user_id === viewer.id) return payment;
  if (mode === "live") {
    if (
      viewer &&
      payment.email === viewer.email &&
      (payment.user_id === viewer.id || payment.user_id === null)
    )
      return payment;

    // A guest can resume in the original browser with the encrypted assessment.
    // After it expires, a verified account with the order email can recover access.
    const { medication, email } = payment;
    if (!viewer && payment.user_id === null && email && isCheckoutMed(medication)) {
      const key = await assessmentCheckoutKey(medication, email).catch(() => null);
      if (key && key === payment.checkout_key) return payment;
    }
  }
  throw new Error("Order is unavailable.");
}

export class CheckoutQuoteChanged extends Error {}

export function legacyCheckoutPrice(med: CheckoutMed, plan: string) {
  if (med === "branded") throw new Error("This plan is unavailable.");
  const product = MEDS[med];
  const price = product.plans.find((option) => option.id === plan)?.total;
  const amountCents = Math.round((price ?? 0) * 100);
  if (!Number.isSafeInteger(amountCents) || amountCents <= 0)
    throw new Error("This plan is unavailable.");
  return { amountCents, productName: product.name };
}

export async function startStripeOrderCheckout(
  account: StripePaymentAccount & { origin: string },
  input: {
    userId: string | null;
    email: string;
    med: CheckoutMed;
    plan: string;
    resultPath: string;
    review: CheckoutReview;
    branded?: BrandedProviderOffer;
    legacyOffer?: ProviderOffer;
  },
) {
  const { email, med, plan, review } = input;
  const checkoutKey = await assessmentCheckoutKey(med, email);
  const result = new URL(input.resultPath, account.origin);
  if (result.origin !== account.origin) throw new Error("Invalid checkout result URL.");

  const reservation = {
    p_user_id: input.userId,
    p_email: email,
    p_mode: account.mode,
    p_account_id: account.accountId,
    p_checkout_key: checkoutKey,
    p_med: med,
    p_result_url: result.href,
  };
  const { branded, legacyOffer } = input;
  function reserveLegacy() {
    const { amountCents, productName } = legacyCheckoutPrice(med, plan);
    if (amountCents !== review.quotedAmount) throw new CheckoutQuoteChanged();
    const legacyReservation = {
      ...reservation,
      p_plan: plan,
      p_product_name: productName,
      p_amount_cents: amountCents,
    };
    return legacyOffer
      ? supabaseAdmin.rpc("reserve_legacy_stripe_checkout", {
          ...legacyReservation,
          p_offer: legacyOffer,
        })
      : supabaseAdmin.rpc("reserve_stripe_order_checkout", legacyReservation);
  }
  if (branded && plan !== "1") throw new CheckoutQuoteChanged();
  const { data: orderId, error } = branded
    ? await supabaseAdmin.rpc("reserve_branded_stripe_checkout", {
        ...reservation,
        p_price_id: branded.priceId,
        p_expected_amount_cents: review.quotedAmount,
        p_offer: branded,
      })
    : await reserveLegacy();
  if (error?.code === "40001") throw new CheckoutQuoteChanged();
  if (error || !orderId) throw new Error("Could not reserve the checkout order.");
  const payment = await loadStripeOrderPayment(orderId, account.mode, input.userId ?? undefined);
  const saved = brandedProviderOffer.safeParse(payment.checkout_offer);
  if (branded) {
    if (!saved.success || checkoutOfferKey(saved.data) !== checkoutOfferKey(branded))
      throw new CheckoutQuoteChanged();
  } else if (saved.success) {
    throw new CheckoutQuoteChanged();
  }
  return openStripeOrderCheckout(account, payment, email, review);
}

export async function readBrandedCheckoutQuote(input: {
  med: CheckoutMed;
  email: string;
  mode: StripeMode;
  offer: BrandedProviderOffer;
  userId: string | null;
}) {
  const { med, email, mode, offer, userId } = input;
  const offerKey = checkoutOfferKey(offer);
  const checkoutKey = await assessmentCheckoutKey(med, email);
  const { data: reservation, error } = await supabaseAdmin
    .from("stripe_order_checkout")
    .select("amount_cents,checkout_offer,orders!inner(product_name,user_id,medication,plan_id)")
    .eq("checkout_key", checkoutKey)
    .eq("payment_mode", mode)
    .maybeSingle();
  if (error) throw new Error("Could not load checkout pricing.");
  if (reservation) {
    const saved = brandedProviderOffer.safeParse(reservation.checkout_offer);
    if (
      reservation.orders.user_id !== userId ||
      reservation.orders.medication !== med ||
      reservation.orders.plan_id !== "1" ||
      !saved.success ||
      checkoutOfferKey(saved.data) !== offerKey
    ) {
      throw new Error("This order does not match the selected plan or account.");
    }
    return {
      amountCents: reservation.amount_cents,
      productName: reservation.orders.product_name,
      offerKey,
    };
  }
  const { data: price, error: priceError } = await supabaseAdmin
    .from("branded_monthly_prices")
    .select("product,strength,amount_cents")
    .eq("id", offer.priceId)
    .single();
  if (priceError || !price) throw new Error("This plan is unavailable.");
  return {
    amountCents: price.amount_cents,
    productName: `${price.product} ${price.strength}`,
    offerKey,
  };
}

// A reservation can outlive a failed Session create. Resume must verify the same
// offer and assessment before it can issue another idempotent Stripe request.
async function checkReservedOffer(
  mode: StripeMode,
  payment: StripeOrderPayment,
  viewerEmail?: string,
) {
  const { medication, plan_id: plan, checkout_offer } = payment;
  // Sandbox orders contain a synthetic email. The assessment uses the verified account email.
  const email = mode === "test" ? viewerEmail : payment.email;
  const saved = checkoutOfferSnapshot.nullish().parse(checkout_offer);
  if (!saved?.priceId && medication !== "branded" && !saved?.states) return;
  if (
    !saved ||
    !isCheckoutMed(medication) ||
    !email ||
    (medication === "branded" && !saved.priceId) ||
    (saved.priceId && plan !== "1")
  )
    throw new CheckoutQuoteChanged();
  const current = belugaCheckoutOffer(mode, medication, plan, saved.offerId);
  if (!current || checkoutOfferKey(current) !== checkoutOfferKey(saved))
    throw new CheckoutQuoteChanged();
  const key = await assessmentCheckoutKey(medication, email).catch(() => null);
  if (!key || key !== payment.checkout_key)
    throw new AssessmentRequired(checkoutAssessmentRequired);
  await belugaCheckoutIntake(mode, medication, plan, email, saved);
}

export async function openStripeOrderCheckout(
  account: StripePaymentAccount,
  payment: StripeOrderPayment,
  viewerEmail?: string,
  review?: CheckoutReview,
) {
  if (account.accountId !== payment.stripe_account_id)
    throw new Error("Stripe account does not match the order.");
  const result = new URL(payment.result_url);
  result.searchParams.set("order", payment.order_id);
  if (payment.payment_status !== "pending") return result.href;

  const needsReview = !hasCurrentRefundPolicy(payment);
  if (needsReview && !review) throw new CheckoutQuoteChanged();
  if (
    review &&
    (!checkoutReview.safeParse(review).success || review.quotedAmount !== payment.amount_cents)
  )
    throw new CheckoutQuoteChanged();

  const { stripe } = account;
  let session: Stripe.Checkout.Session;
  if (payment.stripe_session_id) {
    session = await stripe.checkout.sessions.retrieve(payment.stripe_session_id);
  } else {
    if (Date.now() - Date.parse(payment.created_at) >= STRIPE_WRITE_RETRY_MS) {
      throw new Error("The first checkout attempt must be reconciled before retrying.");
    }
    await checkReservedOffer(account.mode, payment, viewerEmail);
    if (needsReview) await recordRefundPolicy(account, payment);
    const cancel = new URL(result);
    cancel.searchParams.set("cancelled", "true");
    session = await stripe.checkout.sessions.create(
      {
        mode: "payment",
        payment_method_types: ["card"],
        client_reference_id: payment.order_id,
        metadata: { flow: CHECKOUT_FLOW },
        payment_intent_data: { capture_method: "automatic" },
        line_items: [
          {
            quantity: 1,
            price_data: {
              currency: "usd",
              unit_amount: payment.amount_cents,
              product_data: { name: "LegacyRX order" },
            },
          },
        ],
        success_url: result.href,
        cancel_url: cancel.href,
      },
      { idempotencyKey: "legacyrx-order-checkout:" + payment.order_id },
    );
  }

  if (
    !isOrderSession(session, account.mode) ||
    session.client_reference_id !== payment.order_id ||
    session.amount_total !== payment.amount_cents
  ) {
    throw new Error("Stripe session does not match the order.");
  }
  if (payment.stripe_session_id) {
    // A pre-policy session might have been paid before its webhook reached us.
    if (needsReview && session.status === "open" && session.url)
      await recordRefundPolicy(account, payment);
  } else {
    const { error } = await supabaseAdmin.rpc("bind_stripe_order_session", {
      p_order_id: payment.order_id,
      p_account_id: account.accountId,
      p_session_id: session.id,
    });
    if (error) throw new Error("Could not save the Stripe session.");
  }
  return session.status === "open" && session.url ? session.url : result.href;
}

export function isOrderSession(session: Stripe.Checkout.Session, mode: StripeMode) {
  return (
    session.livemode === (mode === "live") &&
    session.mode === "payment" &&
    session.id.startsWith("cs_" + mode + "_") &&
    session.currency === "usd" &&
    session.metadata?.["flow"] === CHECKOUT_FLOW
  );
}
