-- Accept fulfillment and package receipts in the existing same-mode visit registry.
-- The vendor orderId stays in the payload and does not replace the LegacyRX order link.
alter table public.beluga_webhook_events
  drop constraint beluga_webhook_events_event_check,
  add constraint beluga_webhook_events_event_check check (event in (
    'FORM_SUBMITTED',
    'RX_WRITTEN',
    'CONSULT_CONCLUDED',
    'CONSULT_CANCELED',
    'PHARMACY_ORDER_IN_FULFILLMENT',
    'PHARMACY_ORDER_SHIPPED',
    'PHARMACY_ORDER_DELIVERED',
    'PACKAGE_IN_TRANSIT',
    'PACKAGE_OUT_FOR_DELIVERY',
    'PACKAGE_DELIVERED',
    'PACKAGE_DELIVERY_FAILED'
  )),
  add constraint beluga_webhook_events_vendor_order_id_check check (
    event in ('FORM_SUBMITTED', 'RX_WRITTEN', 'CONSULT_CONCLUDED', 'CONSULT_CANCELED')
    or (
      jsonb_typeof(payload -> 'orderId') is not distinct from 'string'
      and (payload ->> 'orderId') ~ '[^[:space:]]'
    )
  );
