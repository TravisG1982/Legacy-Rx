import { useServerFn } from "@tanstack/react-start";
import { useRef, useState, type FormEvent } from "react";
import {
  closeAdminSandboxRefund,
  getAdminSandboxRefund,
  submitAdminSandboxRefund,
} from "@/lib/admin-order-refunds.functions";
import { orderMoney } from "@/lib/order-progress";

type Payment = Awaited<ReturnType<typeof getAdminSandboxRefund>>;
type Refund = { id: string; amountCents: number };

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
  const [payment, setPayment] = useState<Payment>();
  const [confirmation, setConfirmation] = useState<Refund>();
  const [confirmClose, setConfirmClose] = useState(false);
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ message: string; error: boolean }>();
  const inFlight = useRef(false);

  async function load() {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setNotice(undefined);
    setConfirmation(undefined);
    setConfirmClose(false);
    setAmount("");
    try {
      setPayment(await getRefund({ data: { orderId } }));
    } catch {
      setPayment(undefined);
      setNotice({ message: "Could not load this Sandbox payment.", error: true });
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
    setConfirmation({ id: window.crypto.randomUUID(), amountCents });
  }

  async function processRefund(refund: Refund, action: "submit" | "close") {
    if (!payment || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setConfirmation(undefined);
    setConfirmClose(false);
    setNotice(undefined);
    try {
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
      setAmount("");
      setPayment(await getRefund({ data: { orderId } }));
      await onRefund();
      setNotice(refundNotices[status]);
    } catch {
      setPayment(undefined);
      setNotice({
        message:
          "Could not verify this refund. Check the Stripe Dashboard and reload refund details.",
        error: true,
      });
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return (
    <div className="min-w-56 space-y-2">
      {!payment ? (
        <button type="button" className="btn btn-ghost" onClick={() => void load()} disabled={busy}>
          {busy ? "Loading…" : "Refund details"}
        </button>
      ) : payment.active ? (
        <>
          <p>Open request for {orderMoney.format(payment.active.amountCents / 100)}.</p>
          {payment.active.canClose && confirmClose ? (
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
                  onClick={() => setConfirmClose(false)}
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
                  onClick={() => setConfirmClose(true)}
                >
                  Close reviewed request
                </button>
              )}
            </div>
          )}
        </>
      ) : confirmation ? (
        <>
          <p>
            Refund {orderMoney.format(confirmation.amountCents / 100)} to the original Sandbox
            payment?
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy}
              onClick={() => void processRefund(confirmation, "submit")}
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
      ) : (
        <p>No refundable balance.</p>
      )}
      {notice && <p role={notice.error ? "alert" : "status"}>{notice.message}</p>}
    </div>
  );
}
