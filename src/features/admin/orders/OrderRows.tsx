import { OrderStatusDetails } from "@/features/orders/OrderStatusDetails";
import { OrderDialogContent, type OrderActionProps } from "./OrderDialogContent";
import { Dialog, DialogTrigger } from "@/components/ui/dialog";
import { AdminOrderNotes } from "./AdminOrderNotes";
import { AdminOrderRefund } from "./AdminOrderRefund";
import { ClinicalProgress, PaymentProgress } from "@/features/orders/OrderProgress";
import { FulfillmentProgress } from "@/features/orders/FulfillmentProgress";
import { orderMoney, orderStatusLabel } from "@/features/orders/order-progress";
import { belugaCreationErrorLabel } from "@/integrations/beluga/beluga-visit-diagnostics";
import type { AdminOrderPage } from "./admin-orders.functions";

const orderDate = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeZone: "America/New_York",
});
const visitAttemptDate = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeStyle: "medium",
  hourCycle: "h23",
  timeZone: "UTC",
});

type Order = AdminOrderPage["orders"][number];

function VisitIssue({ issue }: { issue: NonNullable<Order["visitIssue"]> }) {
  const missingLink = issue.creation_status === "created";
  const reason = belugaCreationErrorLabel(issue.creation_error_code);
  return (
    <OrderStatusDetails label="Needs review" title="Visit details">
      <p className="font-semibold">
        {missingLink ? "Intake link needs review" : "Beluga visit creation needs review"}
      </p>
      <p className="lx-muted">
        {reason ??
          (missingLink
            ? "A confirmed visit is missing its intake link."
            : "Creation result unavailable.")}
      </p>
      {issue.creation_attempted_at && (
        <p className="lx-muted">
          Attempted{" "}
          <time dateTime={issue.creation_attempted_at}>
            {visitAttemptDate.format(new Date(issue.creation_attempted_at))} UTC
          </time>
        </p>
      )}
    </OrderStatusDetails>
  );
}

const headings = [
  "Order / Date (ET)",
  "Email",
  "Product",
  "Payment",
  "Clinical updates",
  "Fulfillment",
];

function OrderIdentity({ order }: { order: Order }) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <button
          type="button"
          className="block max-w-full truncate font-semibold text-burgundy underline decoration-burgundy/30 underline-offset-4 hover:decoration-current"
          title={`#${order.order_number}`}
          aria-label={`Order details for #${order.order_number}`}
        >
          #{order.order_number}
        </button>
      </DialogTrigger>
      <OrderDialogContent title="Order details" orderNumber={order.order_number}>
        <dl className="grid min-w-0 gap-3 text-sm text-ink">
          <div>
            <dt className="text-muted-foreground">Email</dt>
            <dd className="select-all wrap-anywhere">{order.email}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Product</dt>
            <dd>
              {order.product_name} · {orderMoney.format(order.total)}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Order status</dt>
            <dd>{orderStatusLabel(order.status)}</dd>
          </div>
        </dl>
      </OrderDialogContent>
    </Dialog>
  );
}

export function OrderRows({
  orders,
  sandbox,
  liveRefunds,
  notes,
  disabled,
  onDialogChange,
}: Pick<AdminOrderPage, "orders" | "liveRefunds"> & {
  sandbox: boolean;
  notes: boolean;
} & Pick<OrderActionProps, "disabled" | "onDialogChange">) {
  const payments = sandbox || liveRefunds;
  const actions = notes || payments;
  return (
    <table className="order-list w-full table-fixed text-left text-sm text-ink">
      <caption className="sr-only">{sandbox ? "Sandbox orders" : "Customer orders"}</caption>
      <thead className="bg-cream-warm text-burgundy-deep">
        <tr>
          {headings.map((label) => (
            <th scope="col" key={label}>
              {label}
            </th>
          ))}
          {actions && (
            <th scope="col" className={notes && payments ? "w-28" : "w-20"}>
              Actions
            </th>
          )}
        </tr>
      </thead>
      <tbody>
        {orders.map((order) => {
          const canManagePayment =
            payments &&
            order.environment === (sandbox ? "stripe_test" : "stripe_live") &&
            (order.payment_status === "paid" ||
              order.payment_status === "authorized" ||
              order.payment_status === "refunded");
          return (
            <tr key={order.id} className="align-top">
              <th scope="row" className="font-normal">
                <OrderIdentity order={order} />
                <time className="block text-xs text-muted-foreground" dateTime={order.created_at}>
                  {orderDate.format(new Date(order.created_at))}
                </time>
              </th>
              <td className="order-email" title={order.email}>
                {order.email}
              </td>
              <td data-label="Product">
                {order.product_name}
                {order.status !== order.payment_status &&
                  order.status !== order.fulfillment_status && (
                    <div className="text-muted-foreground">{orderStatusLabel(order.status)}</div>
                  )}
              </td>
              <td data-label="Payment">
                <div className="font-medium tabular-nums">{orderMoney.format(order.total)}</div>
                <PaymentProgress order={order} fallback="—" />
              </td>
              <td data-label="Clinical updates">
                <ClinicalProgress order={order} staff />
                {order.visitIssue && <VisitIssue issue={order.visitIssue} />}
              </td>
              <td data-label="Fulfillment">
                {order.fulfillment_status ? <FulfillmentProgress order={order} compact /> : "—"}
              </td>
              {actions && (
                <td className="order-actions">
                  <div className="flex gap-1.5">
                    {notes && (
                      <AdminOrderNotes
                        disabled={disabled}
                        onDialogChange={onDialogChange}
                        hasNotes={order.hasNotes}
                        orderId={order.id}
                        orderNumber={order.order_number}
                      />
                    )}
                    {canManagePayment && (
                      <AdminOrderRefund
                        orderId={order.id}
                        orderNumber={order.order_number}
                        disabled={disabled}
                        onDialogChange={onDialogChange}
                      />
                    )}
                  </div>
                </td>
              )}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
