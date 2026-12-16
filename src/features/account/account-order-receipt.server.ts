import { sameVerifiedEmail, verifiedAccountEmail } from "./account-access.server";
import { activeStripeCheckout } from "@/features/checkout/stripe-checkout-config.server";
import { loadStripeOrderPayment } from "@/features/checkout/stripe-order-checkout.server";

export async function loadVerifiedOrderReceipt(userId: string, orderId: string) {
  const email = await verifiedAccountEmail(userId);
  const payment = await loadStripeOrderPayment(orderId, "live", userId);
  const intentId = payment.stripe_payment_intent_id;
  if (
    !sameVerifiedEmail(payment.email, email) ||
    (payment.payment_status !== "paid" && payment.payment_status !== "refunded") ||
    !intentId
  ) {
    throw new Error("Receipt is unavailable.");
  }

  const { accountId, stripe } = await activeStripeCheckout("live");
  if (accountId !== payment.stripe_account_id) throw new Error("Receipt is unavailable.");

  const intent = await stripe.paymentIntents.retrieve(intentId, { expand: ["latest_charge"] });
  const charge = intent.latest_charge;
  if (
    !intent.livemode ||
    intent.status !== "succeeded" ||
    intent.amount_received !== payment.amount_cents ||
    intent.currency !== "usd" ||
    typeof charge !== "object" ||
    !charge?.receipt_url
  ) {
    throw new Error("Receipt is unavailable.");
  }

  const receipt = new URL(charge.receipt_url);
  if (receipt.origin !== "https://pay.stripe.com" || receipt.username || receipt.password) {
    throw new Error("Receipt is unavailable.");
  }
  return receipt.href;
}
