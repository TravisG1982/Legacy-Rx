import { useServerFn } from "@tanstack/react-start";
import { useRef, useState, type FormEvent } from "react";
import {
  cancelAdminSandboxOrder,
  closeAdminSandboxRefund,
  getAdminSandboxRefund,
  resumeAdminSandboxFullRefund,
  submitAdminSandboxRefund,
} from "@/features/admin/orders/admin-order-refunds.functions";
import { orderMoney } from "@/features/orders/order-progress";

type Payment = Awaited<ReturnType<typeof getAdminSandboxRefund>>;
type Refund = { id: string; amountCents: number };
type Confirmation = { action: "refund"; refund: Refund } | { action: "close" | "cancel" };
type Notice = { message: string; error: boolean };

const refundNotices = {
  succeeded: { message: "Sandbox refund confirmed.", error: false },
  pending: { message: "Stripe is still processing this refund.", error: false },
  failed: { message: "Stripe marked the refund as failed.", error: true },
  closed: { message: "Unconfirmed refund request closed.", error: false },
};

function asCents(dollars: string) {
  if (!/^\d{1,8}(\.\d{1,2})?$/.test(dollars)) return 0;
  const [whole, fraction = ""] = dollars.split(".");
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
}

export function AdminSandboxRefund({
  orderId,
  onRefund,
}: {
  orderId: string;
  onRefund: () => Promise<void>;
}) {
  const getRefund = useServerFn(getAdminSandboxRefund);
  const submitRefund = useServerFn(submitAdminSandboxRefund);
  const closeRefund = useServerFn(closeAdminSandboxRefund);
  const cancelOrder = useServerFn(cancelAdminSandboxOrder);
  const resumeFullRefund = useServerFn(resumeAdminSandboxFullRefund);
  const [payment, setPayment] = useState<Payment>();
  const [confirmation, setConfirmation] = useState<Confirmation>();
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>();
  const inFlight = useRef(false);

  async function refreshPayment(
    action?: () => Promise<Notice | undefined>,
    failure = "Could not load this Sandbox payment.",
  ) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setNotice(undefined);
    setConfirmation(undefined);
    setAmount("");
    let result: Notice | undefined;
    try {
      result = await action?.();
      setPayment(await getRefund({ data: { orderId } }));
      if (action) await onRefund();
      setNotice(result);
    } catch {
      setPayment(undefined);
      setNotice({
        message: result
          ? `${result.message} Reload payment details to refresh the balance.`
          : failure,
        error: true,
      });
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  function review(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!payment || inFlight.current) return;
    const amountCents = asCents(amount);
    if (amountCents <= 0 || amountCents > payment.availableCents) {
      setNotice({ message: "Enter a refund amount within the available balance.", error: true });
      return;
    }
    setNotice(undefined);
    setConfirmation({ action: "refund", refund: { id: window.crypto.randomUUID(), amountCents } });
  }

  function processRefund(refund: Refund, action: "submit" | "close") {
    if (!payment) return;
    return refreshPayment(async () => {
      const status =
        action === "close"
          ? await closeRefund({ data: { orderId, requestId: refund.id, reviewedInStripe: true } })
          : await submitRefund({
              data: {
                orderId,
                requestId: refund.id,
                amountCents: refund.amountCents,
                expectedAvailableCents: payment.availableCents,
              },
            });
      return refundNotices[status];
    }, "Could not verify this refund. Check the Stripe Dashboard and reload refund details.");
  }

  function processCancellation() {
    return refreshPayment(async () => {
      const result = await cancelOrder({ data: { orderId, confirmed: true } });
      if (result.outcome === "canceled") return refundNotices[result.refund];
      if (result.outcome === "unavailable")
        return {
          message: "This order is no longer eligible for Sandbox cancellation.",
          error: true,
        };
    }, "Could not verify the cancellation or refund. Reload payment details.");
  }

  return (
    <div className="min-w-56 space-y-2">
      {!payment ? (
        <button
          type="button"
          className="btn btn-ghost"
          onClick={() => void refreshPayment()}
          disabled={busy}
        >
          {busy ? "Loading…" : "Refund details"}
        </button>
      ) : payment.active ? (
        <>
          <p>Open request for {orderMoney.format(payment.active.amountCents / 100)}.</p>
          {payment.active.canClose && confirmation?.action === "close" ? (
            <>
              <p>
                Confirm in the Stripe Sandbox Dashboard that this request did not create a refund.
              </p>
              <dl className="text-xs">
                <dt>Stripe payment</dt>
                <dd className="break-all font-mono">{payment.paymentIntent}</dd>
                <dt>Refund request ID</dt>
                <dd className="break-all font-mono">{payment.active.id}</dd>
              </dl>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={busy}
                  onClick={() => {
                    if (payment.active) void processRefund(payment.active, "close");
                  }}
                >
                  Confirm closure
                </button>
                <button
                  type="button"
                  className="btn btn-ghost"
                  disabled={busy}
                  onClick={() => setConfirmation(undefined)}
                >
                  Back
                </button>
              </div>
            </>
          ) : (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className="btn btn-ghost"
                disabled={busy}
                onClick={() => {
                  if (payment.active) void processRefund(payment.active, "submit");
                }}
              >
                {payment.active.canClose ? "Check Stripe status" : "Check or resume refund"}
              </button>
              {payment.active.canClose && (
                <button
                  type="button"
                  className="btn btn-ghost"
                  disabled={busy}
                  onClick={() => setConfirmation({ action: "close" })}
                >
                  Close reviewed request
                </button>
              )}
            </div>
          )}
        </>
      ) : confirmation?.action === "refund" ? (
        <>
          <p>
            Refund {orderMoney.format(confirmation.refund.amountCents / 100)} to the original
            Sandbox payment?
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy}
              onClick={() => void processRefund(confirmation.refund, "submit")}
            >
              Confirm refund
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              disabled={busy}
              onClick={() => setConfirmation(undefined)}
            >
              Back
            </button>
          </div>
        </>
      ) : confirmation?.action === "cancel" ? (
        <>
          <p>
            Cancel this Beluga staging visit? A confirmed cancellation before provider review
            triggers a full Sandbox refund.
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy}
              onClick={() => void processCancellation()}
            >
              Confirm cancellation
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              disabled={busy}
              onClick={() => setConfirmation(undefined)}
            >
              Back
            </button>
          </div>
        </>
      ) : payment.availableCents > 0 ? (
        <form className="space-y-2" onSubmit={review}>
          <p>Available {orderMoney.format(payment.availableCents / 100)}</p>
          <label className="grid gap-1.5">
            Refund amount (USD)
            <input
              className="rounded-md border border-line px-3 py-2"
              inputMode="decimal"
              maxLength={11}
              required
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
            />
          </label>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="btn btn-ghost"
              disabled={busy}
              onClick={() => setAmount((payment.availableCents / 100).toFixed(2))}
            >
              Refund remaining balance
            </button>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              Review
            </button>
          </div>
        </form>
      ) : payment.canResumeEarlierFullRefund ? (
        <>
          <p>A full Sandbox refund has already been requested.</p>
          <button
            type="button"
            className="btn btn-ghost"
            disabled={busy}
            onClick={() =>
              void refreshPayment(async () => {
                const status = await resumeFullRefund({ data: { orderId } });
                return refundNotices[status];
              }, "Could not verify the previous refund. Check the Stripe Sandbox Dashboard.")
            }
          >
            Check or resume previous refund
          </button>
        </>
      ) : (
        <p>No refundable balance.</p>
      )}
      {payment?.cancellation === "ready" && !confirmation && (
        <button
          type="button"
          className="btn btn-ghost"
          disabled={busy}
          onClick={() => setConfirmation({ action: "cancel" })}
        >
          Cancel Sandbox intake
        </button>
      )}
      {payment?.cancellation === "uncertain" && (
        <p>Beluga cancellation is unconfirmed. Review the visit before refunding.</p>
      )}
      {payment?.cancellation === "resolved" && (
        <p>Beluga resolved the visit after provider engagement. Review the refund manually.</p>
      )}
      {payment?.cancellation === "canceled" && (
        <>
          <p>Beluga confirmed cancellation before provider review.</p>
          {payment.canResumeCancellationRefund && (
            <button
              type="button"
              className="btn btn-ghost"
              disabled={busy}
              onClick={() => void processCancellation()}
            >
              Check full Sandbox refund
            </button>
          )}
        </>
      )}
      {notice && <p role={notice.error ? "alert" : "status"}>{notice.message}</p>}
    </div>
  );
}
