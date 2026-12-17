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

export function FulfillmentProgress({ order }: { order: FulfillmentProgressData }) {
  const parsed = pharmacyOrders.safeParse(order.pharmacy_orders);
  const shipments = parsed.success ? parsed.data : [];
  if (!order.fulfillment_status) return null;

  return (
    <div className="text-sm">
      <p>{orderStatusLabel(order.fulfillment_status)}</p>
      {shipments.length > 0 && (
        <ul aria-label="Pharmacy orders" className="lx-muted mt-1 space-y-1">
          {shipments.map((shipment, index) => {
            const showHeading = shipments.length > 1;
            const pharmacyCarrier = shipment.packages.some(({ carrier }) => carrier)
              ? null
              : shipment.carrier;
            if (!showHeading && !pharmacyCarrier && !shipment.packages.length) return null;
            return (
              <li key={shipment.orderId}>
                {showHeading && (
                  <p>
                    Pharmacy order {index + 1} · {orderStatusLabel(shipment.status)}
                  </p>
                )}
                {pharmacyCarrier && <p>Carrier: {pharmacyCarrier}</p>}
                {shipment.packages.map((pack, packageIndex) => (
                  <p key={pack.trackerId ?? packageIndex} className="break-all">
                    {trackingStatusLabels[pack.status]}
                    {pack.carrier && <> · {pack.carrier}</>}
                    {pack.trackerId && (
                      <>
                        {" "}
                        · Tracking: <span>{pack.trackerId}</span>
                      </>
                    )}
                  </p>
                ))}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
