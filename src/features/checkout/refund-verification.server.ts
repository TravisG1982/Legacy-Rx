import { fundsState } from "./stripe-funds.server";
import { belugaApiConfigured, belugaVisitClient } from "@/integrations/beluga/beluga-api.server";
import {
  CHECKOUT_FLOW,
  type StripeOrderPayment,
  type StripePaymentAccount,
} from "./stripe-order-checkout.server";
import { refundStatus, saveStripeOrderRefund } from "./stripe-order-refunds.server";

type AutomaticRefund = {
  operation_id: string;
  claimed_at: string | null;
  amount_cents: number | null;
  stripe_refund_id: string | null;
};

async function readRefundPayment(
  account: StripePaymentAccount,
  payment: StripeOrderPayment,
  operation?: AutomaticRefund,
) {
  if (payment.stripe_account_id !== account.accountId) return "review";
  const { stripe } = account;
  const refundId = operation ? operation.stripe_refund_id : payment.refund_id;
  const id = payment.stripe_payment_intent_id;
  if (!id) return "review";
  const intent = await stripe.paymentIntents.retrieve(id, { expand: ["latest_charge"] });
  const charge = intent.latest_charge;
  if (
    fundsState(intent, account.mode, id, payment.amount_cents, "refund") !== "paid" ||
    !charge ||
    typeof charge === "string"
  )
    return "review";

  // Only the matching operation can recover a lost response. Earlier successful
  // partial refunds are checked against the locked local ledger by ID and amount.
  const prior = new Map<string, number>();
  for await (const refund of stripe.refunds.list({ payment_intent: id })) {
    const metadata = refund.metadata;
    if (
      refund.payment_intent !== id ||
      refund.currency !== "usd" ||
      !refund.id ||
      !Number.isSafeInteger(refund.amount) ||
      refund.amount <= 0 ||
      (metadata?.flow !== undefined && metadata.flow !== CHECKOUT_FLOW) ||
      (metadata?.order_id !== undefined && metadata.order_id !== payment.order_id)
    )
      return "review";
    if (operation && metadata?.operation_id === undefined) {
      if (refund.status !== "succeeded" || prior.has(refund.id)) return "review";
      prior.set(refund.id, refund.amount);
      continue;
    }
    if (
      !(operation ? operation.claimed_at : payment.refund_requested_at) ||
      refund.amount !== (operation ? operation.amount_cents : payment.amount_cents) ||
      metadata?.flow !== CHECKOUT_FLOW ||
      metadata.order_id !== payment.order_id ||
      metadata.refund_request_id !== undefined ||
      metadata.operation_id !== operation?.operation_id ||
      (refundId && refundId !== refund.id) ||
      (!operation && refund.status !== "succeeded" && refund.status !== "pending")
    )
      return "review";
    await saveStripeOrderRefund(account, payment.order_id, refund);
    return refundStatus(refund);
  }
  const refunded = Array.from(prior.values()).reduce((sum, amount) => sum + amount, 0);
  if (
    refundId ||
    charge.refunded !== false ||
    charge.amount_refunded !== refunded ||
    refunded >= payment.amount_cents
  )
    return "review";
  return { priorRefunds: Object.fromEntries(prior), refunded };
}

export async function checkRefundPayment(
  account: StripePaymentAccount,
  payment: StripeOrderPayment,
) {
  const result = await readRefundPayment(account, payment);
  return typeof result === "string" ? result : "verified";
}

export async function verifyRefund(
  account: StripePaymentAccount,
  payment: StripeOrderPayment,
  masterId: string,
  options: {
    verifyResolution?: boolean;
    operation?: AutomaticRefund;
    expiry?: "unopened" | "expired";
  } = {},
) {
  const { operation, expiry } = options;
  const visit = belugaApiConfigured(account.mode)
    ? await belugaVisitClient(account.mode)
        .refundVisitStatus(masterId, expiry ? "expiry" : "refund")
        .catch(() => "unverified" as const)
    : "unverified";
  const expected =
    operation || options.verifyResolution
      ? "resolved"
      : expiry === "unopened"
        ? "missing"
        : "canceled";
  const evidence =
    visit === expected || operation?.claimed_at
      ? await readRefundPayment(account, payment, operation).catch(() => "unverified" as const)
      : "unverified";
  return typeof evidence === "string"
    ? { visit, status: evidence, priorRefunds: {}, refunded: 0 }
    : { visit, status: "verified" as const, ...evidence };
}
