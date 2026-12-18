import type Stripe from "stripe";
import type { StripeMode } from "./stripe-checkout-config.server";

function matchesIntent(intent: Stripe.PaymentIntent, mode: StripeMode, id: string, amount: number) {
  return (
    intent.id === id &&
    intent.livemode === (mode === "live") &&
    intent.currency === "usd" &&
    intent.amount === amount &&
    Number.isSafeInteger(amount) &&
    amount > 0
  );
}

// Never treat a partial capture as either a fully paid or a fully releasable order.
export function fundsState(
  intent: Stripe.PaymentIntent,
  mode: StripeMode,
  id: string,
  amount: number,
  purpose: "checkout" | "refund",
) {
  if (!matchesIntent(intent, mode, id, amount)) return "review";
  if (
    intent.status === "canceled" &&
    intent.amount_received === 0 &&
    intent.amount_capturable === 0
  )
    return "released";
  const charge = intent.latest_charge;
  if (
    !charge ||
    typeof charge === "string" ||
    charge.payment_intent !== id ||
    charge.currency !== "usd" ||
    charge.livemode !== intent.livemode ||
    charge.disputed !== false ||
    charge.status !== "succeeded"
  )
    return "review";
  if (
    intent.status === "succeeded" &&
    charge.captured === true &&
    charge.amount_captured === amount &&
    intent.amount_received === amount
  ) {
    // A late completion must not open intake after money was returned.
    // Refund reconciliation still needs to inspect the original capture.
    if (purpose === "checkout" && (charge.amount_refunded !== 0 || charge.refunded !== false))
      return "review";
    return "paid";
  }
  if (
    intent.status === "requires_capture" &&
    intent.amount_received === 0 &&
    intent.amount_capturable === amount &&
    charge.captured === false &&
    charge.amount_captured === 0 &&
    charge.amount_refunded === 0 &&
    charge.refunded === false &&
    charge.amount === amount
  )
    return "authorized";
  return "review";
}
