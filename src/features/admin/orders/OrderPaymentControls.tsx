import { orderMoney } from "@/features/orders/order-progress";
import type { Payment } from "./order-payment";
import type { useOrderPayment } from "./use-order-payment";

type Props = { payment: Payment; actions: ReturnType<typeof useOrderPayment> };

export function OrderPaymentControls({ payment, actions }: Props) {
  const { confirmation, confirm, busy, processRefund, resumePreviousRefund } = actions;
  if (confirmation) return <PaymentConfirmation payment={payment} actions={actions} />;

  if (payment.authorizedCents) {
    return (
      <>
        <p>{orderMoney.format(payment.authorizedCents / 100)} authorized. No funds collected.</p>
        <button
          type="button"
          className="btn btn-ghost"
          disabled={busy}
          onClick={() => confirm({ action: "release" })}
        >
          Release authorization
        </button>
      </>
    );
  }

  const { active } = payment;
  if (active) {
    return (
      <>
        <p>Open request for {orderMoney.format(active.amountCents / 100)}.</p>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="btn btn-ghost"
            disabled={busy}
            onClick={() => void processRefund(active, "submit")}
          >
            {active.canClose ? "Check Stripe status" : "Check or resume refund"}
          </button>
          {active.canClose && (
            <button
              type="button"
              className="btn btn-ghost"
              disabled={busy}
              onClick={() => confirm({ action: "close" })}
            >
              Close reviewed request
            </button>
          )}
        </div>
      </>
    );
  }

  if (payment.availableCents > 0) return <RefundForm payment={payment} actions={actions} />;
  if (payment.canResumeEarlierFullRefund) {
    return (
      <>
        <p>A full refund has already been requested.</p>
        <button
          type="button"
          className="btn btn-ghost"
          disabled={busy}
          onClick={() => void resumePreviousRefund()}
        >
          Check or resume previous refund
        </button>
      </>
    );
  }
  return payment.referralStatus ? null : <p>No refundable balance.</p>;
}

function RefundForm({ payment, actions }: Props) {
  const { busy, amount, changeAmount, review, notice } = actions;
  return (
    <form className="grid gap-4" onSubmit={review}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-muted-foreground">Available to refund</span>
        <strong className="text-xl tabular-nums">
          {orderMoney.format(payment.availableCents / 100)}
        </strong>
      </div>
      <label className="grid gap-1.5">
        Refund amount (USD)
        <input
          className="order-field"
          aria-invalid={notice?.amountError || undefined}
          placeholder="0.00"
          inputMode="decimal"
          maxLength={11}
          required
          value={amount}
          onChange={(event) => changeAmount(event.target.value)}
        />
      </label>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className="btn btn-ghost"
          disabled={busy}
          onClick={() => changeAmount((payment.availableCents / 100).toFixed(2))}
        >
          Use full amount
        </button>
        <button type="submit" className="btn btn-primary" disabled={busy}>
          Review refund
        </button>
      </div>
    </form>
  );
}

function PaymentConfirmation({ payment, actions }: Props) {
  const { confirmation, confirm, busy, processRefund, releaseHold, processCancellation } = actions;
  if (!confirmation) return null;
  const common = { disabled: busy, onBack: () => confirm() };
  const live = payment.mode === "live";
  switch (confirmation.action) {
    case "release":
      if (!payment.authorizedCents) return null;
      return (
        <>
          <p>
            Cancel this order and release the {orderMoney.format(payment.authorizedCents / 100)}{" "}
            card hold?
          </p>
          <ConfirmAction {...common} label="Confirm release" onConfirm={() => void releaseHold()} />
        </>
      );
    case "close": {
      const { active } = payment;
      if (!active?.canClose) return null;
      return (
        <>
          <p>
            Confirm in the Stripe Dashboard that this request for{" "}
            {orderMoney.format(active.amountCents / 100)} did not create a refund.
          </p>
          <dl className="text-xs">
            <dt>Stripe payment</dt>
            <dd className="break-all font-mono">{payment.paymentIntent}</dd>
            <dt>Refund request ID</dt>
            <dd className="break-all font-mono">{active.id}</dd>
          </dl>
          <ConfirmAction
            {...common}
            label="Confirm closure"
            onConfirm={() => void processRefund(active, "close")}
          />
        </>
      );
    }
    case "refund":
      return (
        <>
          <p>
            Refund {orderMoney.format(confirmation.refund.amountCents / 100)} to the original{" "}
            {live ? "live" : "Sandbox"} payment?
          </p>
          <ConfirmAction
            {...common}
            label="Confirm refund"
            onConfirm={() => void processRefund(confirmation.refund, "submit")}
          />
        </>
      );
    case "cancel":
      return (
        <>
          <p>
            Cancel this Beluga {live ? "live" : "staging"} visit? A confirmed cancellation before
            provider review triggers a full refund.
          </p>
          <ConfirmAction
            {...common}
            label="Confirm cancellation"
            onConfirm={() => void processCancellation()}
          />
        </>
      );
  }
}

function ConfirmAction({
  label,
  disabled,
  onConfirm,
  onBack,
}: {
  label: string;
  disabled: boolean;
  onConfirm: () => void;
  onBack: () => void;
}) {
  return (
    <div className="flex flex-wrap justify-end gap-2">
      <button type="button" className="btn btn-ghost" disabled={disabled} onClick={onBack}>
        Back
      </button>
      <button type="button" className="btn btn-primary" disabled={disabled} onClick={onConfirm}>
        {label}
      </button>
    </div>
  );
}
