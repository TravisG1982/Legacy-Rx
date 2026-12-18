import { useServerFn } from "@tanstack/react-start";
import { useRef, useState, type FormEvent } from "react";
import type { OrderActionProps } from "./OrderDialogContent";
import {
  cancelAdminOrder,
  releaseAdminAuthorization,
  closeAdminOrderRefund,
  getAdminOrderRefund,
  resumeAdminSandboxFullRefund,
  submitAdminOrderRefund,
} from "./admin-order-refunds.functions";
import {
  cancellationNotice,
  refundAmountCents,
  refundNotices,
  type Notice,
  type Payment,
} from "./order-payment";

type Refund = { id: string; amountCents: number };
type Confirmation =
  | { action: "refund"; refund: Refund }
  | { action: "close" | "cancel" | "release" };

export function useOrderPayment(
  orderId: string,
  onDialogChange: OrderActionProps["onDialogChange"],
) {
  const [open, setOpen] = useState(false);
  const getRefund = useServerFn(getAdminOrderRefund);
  const submitRefund = useServerFn(submitAdminOrderRefund);
  const closeRefund = useServerFn(closeAdminOrderRefund);
  const release = useServerFn(releaseAdminAuthorization);
  const cancelOrder = useServerFn(cancelAdminOrder);
  const resumeFullRefund = useServerFn(resumeAdminSandboxFullRefund);
  const [payment, setPayment] = useState<Payment>();
  const [confirmation, setConfirmation] = useState<Confirmation>();
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>();
  const inFlight = useRef(false);

  async function refreshPayment(
    action?: () => Promise<Notice>,
    failure = "Could not load this Stripe payment.",
  ) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setNotice(undefined);
    let result: Notice | undefined;
    try {
      result = await action?.();
      const updated = await getRefund({ data: { orderId } });
      setPayment(updated);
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
      setConfirmation(undefined);
      setAmount("");
      inFlight.current = false;
      setBusy(false);
    }
  }

  function changeAmount(value: string) {
    setAmount(value);
    setNotice(undefined);
  }

  function review(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!payment || inFlight.current) return;
    const amountCents = refundAmountCents(amount, payment.availableCents);
    if (amountCents === null) {
      setNotice({
        message: "Enter a refund amount within the available balance.",
        error: true,
        amountError: true,
      });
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

  function releaseHold() {
    return refreshPayment(async () => {
      const result = await release({ data: { orderId, confirmed: true } });
      if (result === "released")
        return { message: "Authorization released. No refund was issued.", error: false };
      if (result === "paid")
        return {
          message: "Payment was captured. Review the charge before issuing a refund.",
          error: true,
        };
      return { message: "Release unconfirmed. Check the payment in Stripe.", error: true };
    }, "Check the authorization in Stripe before retrying.");
  }

  function processCancellation() {
    return refreshPayment(
      async () => cancellationNotice(await cancelOrder({ data: { orderId, confirmed: true } })),
      "Could not verify the cancellation or refund. Reload payment details.",
    );
  }

  function resumePreviousRefund() {
    return refreshPayment(async () => {
      const status = await resumeFullRefund({ data: { orderId } });
      return refundNotices[status];
    }, "Could not verify the previous refund. Check the Stripe Sandbox Dashboard.");
  }

  function changeOpen(next: boolean) {
    if (inFlight.current && payment) return;
    setOpen(next);
    onDialogChange(next ? "payment" : null);
    if (next) {
      setPayment(undefined);
      setConfirmation(undefined);
      setAmount("");
      void refreshPayment();
    }
  }

  function confirm(action?: Confirmation) {
    setNotice(undefined);
    setConfirmation(action);
  }

  return {
    open,
    changeOpen,
    busy,
    notice,
    payment,
    amount,
    changeAmount,
    review,
    confirmation,
    confirm,
    processRefund,
    processCancellation,
    releaseHold,
    resumePreviousRefund,
    reload: () => refreshPayment(),
  };
}
