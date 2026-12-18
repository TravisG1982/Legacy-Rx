import { OrderStatusDetails } from "./OrderStatusDetails";
import { orderMoney, type OrderProgressData } from "@/features/orders/order-progress";

const paymentLabels: Record<string, string> = {
  pending: "Awaiting payment",
  expired: "Checkout expired",
  authorized: "Authorized · not charged",
  released: "Authorization released",
  paid: "Paid",
  refunded: "Fully refunded",
};

const refundLabels: Record<string, string> = {
  pending: "Refund pending",
  succeeded: "Refund completed",
};

export function PaymentProgress({
  order,
  fallback,
}: {
  order: OrderProgressData;
  fallback: string;
}) {
  const payment = order.payment_status && paymentLabels[order.payment_status];
  const refund = order.refund_status && refundLabels[order.refund_status];
  const refundedCents = order.refunded_amount_cents ?? 0;
  const partial = order.payment_status === "paid" && refundedCents > 0;
  return (
    <div>
      <div>{payment || fallback}</div>
      {partial && (
        <div className="text-sm lx-muted">
          Partially refunded · {orderMoney.format(refundedCents / 100)}
        </div>
      )}
      {refund &&
        order.payment_status !== "refunded" &&
        (!partial || order.refund_status !== "succeeded") && (
          <div className="text-sm lx-muted">{refund}</div>
        )}
      {order.refund_failed && <div className="text-sm lx-muted">A refund attempt failed.</div>}
    </div>
  );
}

export function ClinicalProgress({ order, staff }: { order: OrderProgressData; staff?: boolean }) {
  const review = order.visit_outcome === "review";
  const milestones = [
    order.intake_submitted && "Intake submitted",
    order.consultation_completed && "Consultation completed",
    order.visit_outcome === "referred" && "Treatment not approved at this time",
    order.visit_outcome === "prescribed" && !order.prescription_written && "Treatment approved",
    order.prescription_written && !review && "Prescription recorded",
    order.cancellation_requested && "Cancellation requested",
    review && staff && "Conflicting updates — review required",
  ].filter((message): message is string => typeof message === "string");

  if (!milestones.length)
    return staff ? <span className="lx-muted">No clinical update</span> : null;
  const list = (
    <ul aria-label="Clinical updates" className="text-sm lx-muted">
      {milestones.map((message) => (
        <li key={message}>{message}</li>
      ))}
    </ul>
  );
  if (staff && milestones.length > 1) {
    return (
      <OrderStatusDetails label={milestones[milestones.length - 1]} title="Clinical updates">
        {list}
      </OrderStatusDetails>
    );
  }
  return list;
}
