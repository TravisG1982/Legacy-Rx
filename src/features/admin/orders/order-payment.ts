import type { cancelAdminOrder, getAdminOrderRefund } from "./admin-order-refunds.functions";

export type Payment = Awaited<ReturnType<typeof getAdminOrderRefund>>;
export type Notice = { message: string; error: boolean; amountError?: boolean };
export const resolvedCancellation =
  "Beluga resolved the visit. Cancellation is unconfirmed. Review the refund manually.";

export const refundNotices = {
  succeeded: { message: "Refund confirmed.", error: false },
  pending: { message: "Stripe is still processing this refund.", error: false },
  failed: { message: "Stripe marked the refund as failed.", error: true },
  closed: { message: "Unconfirmed refund request closed.", error: false },
};

export const referralNotices: Record<NonNullable<Payment["referralStatus"]>, string> = {
  queued: "The automatic refund is queued for verification.",
  processing:
    "An automatic refund was requested. Verify its status in Stripe before taking further action.",
  pending: "Stripe is processing the automatic refund.",
  succeeded: "Stripe confirmed the automatic refund after consultation.",
  failed: "Stripe reported a failed automatic refund. Review the payment manually.",
  policy:
    "The agreed consultation fee could not be verified. Review the checkout terms before refunding.",
  payment: "Check Stripe and any previous refunds before issuing a manual refund.",
  pharmacy: "Prescription or pharmacy activity found. Customer support must review this order.",
  conflict: "Conflicting visit records. Verify the outcome with Beluga before refunding.",
  unverified: "Automatic refund unconfirmed. Check Beluga and Stripe before taking further action.",
};

export function refundAmountCents(dollars: string, availableCents: number) {
  if (!/^\d{1,8}(\.\d{1,2})?$/.test(dollars)) return null;
  const [whole, fraction = ""] = dollars.split(".");
  const amount = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return amount > 0 && amount <= availableCents ? amount : null;
}

export function cancellationNotice(result: Awaited<ReturnType<typeof cancelAdminOrder>>): Notice {
  switch (result.outcome) {
    case "canceled":
      return refundNotices[result.refund];
    case "processing":
      return {
        message: "A refund request is already in progress. Check again in a few minutes.",
        error: false,
      };
    case "pharmacy":
    case "payment":
    case "conflict":
      return { message: referralNotices[result.outcome], error: true };
    case "unverified":
      return {
        message: "Cancellation or refund unconfirmed. Check Beluga and Stripe before retrying.",
        error: true,
      };
    case "unavailable":
      return { message: "This order is no longer eligible for cancellation.", error: true };
    case "resolved":
      return { message: resolvedCancellation, error: true };
  }
}
