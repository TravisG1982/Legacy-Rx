-- Calendar deliveries belong to the visit, independent of any pharmacy order.
-- Keep the existing same-mode receiver, visit lock and append-only grants.
alter table public.beluga_webhook_events
  drop constraint beluga_webhook_events_event_check,
  drop constraint beluga_webhook_events_vendor_order_id_check,
  add constraint beluga_webhook_events_event_check check (event in (
    'FORM_SUBMITTED',
    'RX_WRITTEN',
    'CONSULT_CONCLUDED',
    'CONSULT_CANCELED',
    'BOOKING_CREATED',
    'BOOKING_RESCHEDULED',
    'BOOKING_CANCELLED',
    'NO_SHOW',
    'PHARMACY_ORDER_IN_FULFILLMENT',
    'PHARMACY_ORDER_SHIPPED',
    'PHARMACY_ORDER_DELIVERED',
    'PACKAGE_IN_TRANSIT',
    'PACKAGE_OUT_FOR_DELIVERY',
    'PACKAGE_DELIVERED',
    'PACKAGE_DELIVERY_FAILED'
  )),
  add constraint beluga_webhook_events_vendor_order_id_check check (
    event in (
      'FORM_SUBMITTED', 'RX_WRITTEN', 'CONSULT_CONCLUDED', 'CONSULT_CANCELED',
      'BOOKING_CREATED', 'BOOKING_RESCHEDULED', 'BOOKING_CANCELLED', 'NO_SHOW'
    ) or (
      jsonb_typeof(payload -> 'orderId') is not distinct from 'string'
      and (payload ->> 'orderId') ~ '[^[:space:]]'
    )
  ),
  add constraint beluga_webhook_events_booking_payload_check check (
    event not in ('BOOKING_CREATED', 'BOOKING_RESCHEDULED', 'BOOKING_CANCELLED', 'NO_SHOW')
    or payload = jsonb_build_object('masterId', master_id, 'event', event)
  );
