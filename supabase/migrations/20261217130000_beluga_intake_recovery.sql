alter table public.beluga_visits
  add column creation_retry_attempted boolean not null default false,
  add column intake_confirmed_at timestamptz,
  add constraint beluga_visit_confirmed_intake_has_no_link check (
    intake_confirmed_at is null or (creation_status = 'created' and form_link is null)
  ),
  drop constraint beluga_visit_creation_error_is_safe,
  add constraint beluga_visit_creation_error_is_safe check (
    creation_error_code is null or (
      creation_attempted_at is not null
      and creation_status <> 'pending'
      and form_link is null
      and creation_error_code in (
        'timeout', 'access_denied', 'network_error', 'http_error',
        'invalid_response', 'request_rejected', 'duplicate_master_id'
      )
    )
  );

create or replace view public.order_overviews with (security_invoker = true) as
select
  o.id, o.user_id, o.email, o.order_number, o.product_name, o.created_at,
  o.total, o.status, o.environment,
  o.order_number || ' ' || o.email as search_text,
  checkout.payment_status,
  case
    when refunds.pending or checkout.refund_status = 'pending'
      or (checkout.refund_requested_at is not null and checkout.refund_status is null)
      or exists (
        select 1 from public.stripe_admin_refund_requests request
        where request.order_id = checkout.order_id and request.stripe_refund_id is null
          and request.closed_at is null
      ) then 'pending'
    when refunds.confirmed_cents > 0 then 'succeeded'
    when refunds.failed or checkout.refund_status = 'failed' then 'failed'
  end as refund_status,
  coalesce(beluga.intake_submitted, false) as intake_submitted,
  coalesce(beluga.consultation_completed, false) as consultation_completed,
  coalesce(beluga.prescription_written, false) as prescription_written,
  case
    when beluga.referred and (beluga.prescribed or beluga.prescription_written) then 'review'
    when beluga.referred then 'referred'
    when beluga.prescribed then 'prescribed'
  end as visit_outcome,
  case when checkout.order_id is not null then coalesce(refunds.confirmed_cents, 0)::integer end
    as refunded_amount_cents,
  coalesce(refunds.failed or checkout.refund_status = 'failed', false) as refund_failed,
  coalesce(beluga.cancellation_requested, false) as cancellation_requested,
  checkout.refund_requested_at is not null as full_refund_requested
from public.orders o
left join public.stripe_order_checkout checkout
  on checkout.order_id = o.id and o.environment = 'stripe_' || checkout.payment_mode
left join lateral (
  select
    sum(r.amount_cents) filter (where r.status = 'succeeded') as confirmed_cents,
    bool_or(r.status = 'pending') as pending,
    bool_or(r.status = 'failed') as failed
  from public.stripe_order_refunds r where r.order_id = checkout.order_id
) refunds on true
left join lateral (
  select
    bool_or(v.intake_confirmed_at is not null or e.event = 'FORM_SUBMITTED') as intake_submitted,
    bool_or(e.event = 'CONSULT_CONCLUDED') as consultation_completed,
    bool_or(e.event = 'RX_WRITTEN') as prescription_written,
    bool_or(e.event = 'CONSULT_CANCELED') as cancellation_requested,
    bool_or(e.event = 'CONSULT_CONCLUDED' and e.payload ->> 'visitOutcome' = 'referred') as referred,
    bool_or(e.event = 'CONSULT_CONCLUDED' and e.payload ->> 'visitOutcome' = 'prescribed') as prescribed
  from public.beluga_visits v
  left join public.beluga_webhook_events e on e.master_id = v.master_id and e.environment = v.environment
  where v.order_id = o.id and v.environment = checkout.payment_mode
) beluga on true;
