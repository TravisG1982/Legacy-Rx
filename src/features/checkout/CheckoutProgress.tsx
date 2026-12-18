import { Check, Clock3, CircleAlert } from "lucide-react";
import { checkoutProgress } from "./checkout-progress";
import type { CheckoutStatus } from "./use-checkout-status";

const indicators = {
  done: { icon: Check, description: "Completed" },
  current: { icon: Clock3, description: "In progress" },
  next: { icon: null, description: "Upcoming" },
  attention: { icon: CircleAlert, description: "Needs attention" },
};

export function CheckoutProgress({
  order,
  leftCheckout,
  stale,
}: {
  order: CheckoutStatus;
  leftCheckout?: boolean;
  stale: boolean;
}) {
  const { steps, title, detail } = checkoutProgress(order, leftCheckout);
  return (
    <>
      <ol aria-label="Order progress" className="checkout-track">
        {steps.map(({ label, state }, i) => {
          const { icon: Icon, description } = indicators[state];
          return (
            <li key={label} data-state={state}>
              <span aria-hidden="true">{Icon ? <Icon size={17} /> : i + 1}</span>
              <span className="sr-only">{description} </span>
              {label}
            </li>
          );
        })}
      </ol>
      <div role="status" className="space-y-2">
        {stale && (
          <p className="m-0 text-sm font-medium text-burgundy">
            Couldn’t refresh. Showing the last known order status.
          </p>
        )}
        <h2 className="m-0 text-2xl text-ink">{title}</h2>
        <p className="m-0 text-[.95rem] text-muted-foreground">{detail}</p>
      </div>
    </>
  );
}
