import { OrderStatusDetails } from "./OrderStatusDetails";
import { z } from "zod";
import {
  fulfillmentStatuses,
  orderStatusLabel,
  trackingStatuses,
  trackingStatusLabels,
  type FulfillmentProgressData,
} from "./order-progress";

const pharmacyOrders = z.array(
  z.object({
    orderId: z.string(),
    status: z.enum(fulfillmentStatuses),
    carrier: z.string().nullable(),
    packages: z.array(
      z.object({
        trackerId: z.string().nullable(),
        carrier: z.string().nullable(),
        status: z.enum(trackingStatuses),
      }),
    ),
  }),
);

export function FulfillmentProgress({
  order,
  compact = false,
}: {
  order: FulfillmentProgressData;
  compact?: boolean;
}) {
  const parsed = pharmacyOrders.safeParse(order.pharmacy_orders);
  const shipments = parsed.success ? parsed.data : [];
  if (!order.fulfillment_status) return null;

  const label = orderStatusLabel(order.fulfillment_status);
  const details = shipments.length > 1 || shipments.some((s) => s.carrier || s.packages.length);
  if (!details) return <span className="text-sm">{label}</span>;
  const list = (
    <ul
      aria-label="Pharmacy orders"
      className="mt-1 divide-y divide-line text-sm text-muted-foreground [&_p]:m-0"
    >
      {shipments.map((shipment, index) => {
        const showHeading = shipments.length > 1;
        const pharmacyCarrier = shipment.packages.some(({ carrier }) => carrier)
          ? null
          : shipment.carrier;
        return (
          <li key={shipment.orderId} className="grid gap-1 py-3 wrap-anywhere first:pt-0 last:pb-0">
            {showHeading && (
              <p className="font-medium text-ink">
                Pharmacy order {index + 1} · {orderStatusLabel(shipment.status)}
              </p>
            )}
            {pharmacyCarrier && <p>Carrier: {pharmacyCarrier}</p>}
            {shipment.packages.map((pack, packageIndex) => (
              <p key={pack.trackerId ?? packageIndex}>
                {trackingStatusLabels[pack.status]}
                {pack.carrier && <> · {pack.carrier}</>}
                {pack.trackerId && (
                  <span className="block">
                    Tracking: <span className="select-all">{pack.trackerId}</span>
                  </span>
                )}
              </p>
            ))}
          </li>
        );
      })}
    </ul>
  );
  if (compact) {
    return (
      <OrderStatusDetails label={label} title="Fulfillment details">
        {list}
      </OrderStatusDetails>
    );
  }
  return (
    <div className="text-sm">
      <p>{label}</p>
      {list}
    </div>
  );
}
