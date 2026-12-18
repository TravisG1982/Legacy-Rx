import { consultationFee } from "./refund-policy";

const terms = [
  [
    "Before a billable consultation",
    "If you cancel before a billable consultation and before your prescription is sent to the pharmacy, you’ll receive a full refund.",
  ],
  [
    "Incomplete medical intake",
    "Submit your medical form within 14 calendar days after payment. If it’s still incomplete, we’ll automatically cancel your order, issue a full refund and notify you.",
  ],
  [
    "After a billable consultation",
    `If you cancel before your prescription is sent to the pharmacy, we’ll deduct the ${consultationFee} consultation fee and refund the remaining eligible balance.`,
  ],
  [
    "If you’re medically ineligible",
    `We’ll refund the medication and any services you didn’t receive. We’ll keep only the ${consultationFee} fee if the consultation was billable.`,
  ],
  [
    "At the pharmacy",
    "Once your prescription is sent to the pharmacy, our support team reviews cancellation requests individually.",
  ],
] as const;

export function RefundPolicy() {
  return (
    <>
      <dl className="text-ink">
        {terms.map(([heading, description]) => (
          <div
            key={heading}
            className="grid gap-x-5 gap-y-1 border-t border-(--line) py-2.5 md:grid-cols-[1fr_2.4fr]"
          >
            <dt className="font-semibold text-burgundy">{heading}</dt>
            <dd>{description}</dd>
          </div>
        ))}
      </dl>
      <p className="mb-0 border-t border-(--line) pt-3 text-sm text-muted-foreground">
        Once we issue a refund, it typically takes 5–10 business days to appear on your statement,
        depending on your bank or card issuer.
      </p>
    </>
  );
}
