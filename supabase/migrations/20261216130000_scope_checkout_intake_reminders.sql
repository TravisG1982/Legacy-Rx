create function public.checkout_intake_reminder_windows(p_paid_at timestamptz)
returns table (reminder_day smallint, due_at timestamptz, expires_at timestamptz)
language sql immutable security invoker set search_path = '' as $$
  select day::smallint,
    p_paid_at + make_interval(hours => day * 24),
    p_paid_at + make_interval(hours => next_day * 24)
  from (values (1, 3), (3, 7), (7, 10), (10, 13), (13, 14)) milestone(day, next_day);
$$;

create or replace view public.eligible_checkout_intake_reminders with (security_invoker = true) as
select checkout.order_id, reminder_window.reminder_day, reminder_window.due_at, reminder_window.expires_at
from public.stripe_order_checkout checkout
join public.orders o on o.id = checkout.order_id
join lateral (
  select event.received_at
  from public.stripe_order_checkout_events event
  where event.order_id = checkout.order_id
    and event.stripe_account_id = checkout.stripe_account_id
    and event.event_type = 'checkout.session.completed'
  order by event.received_at
  limit 1
) payment on true
cross join lateral public.checkout_intake_reminder_windows(payment.received_at) reminder_window
where checkout.payment_mode = 'live'
  and o.environment = 'stripe_live'
  and o.status = 'paid'
  and checkout.payment_status = 'paid'
  and checkout.refund_requested_at is null
  and checkout.refund_status is null
  and reminder_window.due_at <= now()
  and now() < reminder_window.expires_at
  and not exists (
    select 1 from public.beluga_visits v
    join public.beluga_webhook_events event
      on event.master_id = v.master_id and event.environment = v.environment
    where v.order_id = checkout.order_id and v.environment = checkout.payment_mode
      and event.event in ('FORM_SUBMITTED', 'RX_WRITTEN', 'CONSULT_CONCLUDED', 'CONSULT_CANCELED')
  );

revoke all on function public.checkout_intake_reminder_windows(timestamptz) from public, anon, authenticated, service_role;
grant execute on function public.checkout_intake_reminder_windows(timestamptz) to service_role;
