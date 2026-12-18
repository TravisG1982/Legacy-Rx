import { ChevronDown } from "lucide-react";
import { useState } from "react";
import { consultationFee, refundPolicyVersion, type CheckoutReview } from "./refund-policy";
import { RefundPolicy } from "./RefundPolicy";

export function PaymentReview({
  amountCents,
  busy,
  onConfirm,
  label = "Continue to payment",
}: {
  amountCents?: number;
  busy: boolean;
  onConfirm: (review: CheckoutReview) => void;
  label?: string;
}) {
  const [accepted, setAccepted] = useState(false);
  const disabled = busy || amountCents === undefined;

  return (
    <div className="space-y-4 text-[0.925rem] leading-normal text-ink">
      <p className="mb-0">
        Your total includes a <strong>{consultationFee} consultation fee</strong>. You’ll be charged
        when you complete checkout. There are no additional mandatory fees.
      </p>
      <details open className="group rounded-xl border border-(--line) bg-cream-card">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 rounded-xl px-4 py-3.5 font-semibold text-burgundy focus-visible:outline-2 [&::-webkit-details-marker]:hidden">
          Cancellation and refund policy
          <ChevronDown aria-hidden="true" className="size-5 shrink-0 group-open:rotate-180" />
        </summary>
        <div className="px-4 pb-4">
          <RefundPolicy />
        </div>
      </details>
      <label className="flex items-start gap-3 py-1">
        <input
          type="checkbox"
          required
          checked={accepted}
          disabled={disabled}
          className="mt-0.5 size-5 shrink-0 accent-burgundy"
          onChange={(event) => setAccepted(event.currentTarget.checked)}
        />
        I have read and acknowledge the cancellation and refund policy.
      </label>
      <button
        type="button"
        className="btn btn-primary w-full max-w-72"
        disabled={disabled || !accepted}
        onClick={() => {
          if (!disabled && accepted)
            onConfirm({ accepted, version: refundPolicyVersion, quotedAmount: amountCents });
        }}
      >
        {busy ? "Opening payment…" : label}
      </button>
    </div>
  );
}
