import { includedConsultationCents } from "@/features/catalog/branded-pricing";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { refundPolicyVersion } from "./refund-policy";
import type { StripeOrderPayment, StripePaymentAccount } from "./stripe-order-checkout.server";

export function hasCurrentRefundPolicy(payment: StripeOrderPayment) {
  return Boolean(
    payment.refund_policy_accepted_at &&
    payment.refund_policy_version === refundPolicyVersion &&
    payment.consultation_fee_cents === includedConsultationCents,
  );
}

export async function recordRefundPolicy(
  account: StripePaymentAccount,
  payment: StripeOrderPayment,
) {
  const { data, error } = await supabaseAdmin.rpc("accept_checkout_refund_policy", {
    p_order_id: payment.order_id,
    p_mode: account.mode,
    p_account_id: account.accountId,
    p_amount_cents: payment.amount_cents,
    p_version: refundPolicyVersion,
    p_consultation_fee_cents: includedConsultationCents,
  });
  if (error || data !== true) throw new Error("Could not confirm the checkout policy.");
}
