create index stripe_checkout_completion_order_idx
  on public.stripe_order_checkout_events (order_id, stripe_account_id, received_at)
  where event_type = 'checkout.session.completed';

create table public.checkout_intake_reminders (
  order_id uuid not null references public.stripe_order_checkout(order_id),
  reminder_day smallint not null check (reminder_day in (1, 3, 7, 10, 13)),
  due_at timestamptz not null,
  expires_at timestamptz not null,
  queued_at timestamptz not null default now(),
  sent_at timestamptz,
  primary key (order_id, reminder_day),
  check (expires_at > due_at)
);

alter table public.checkout_intake_reminders enable row level security;
revoke all on public.checkout_intake_reminders from public, anon, authenticated, service_role;
grant select on public.checkout_intake_reminders to service_role;

-- A missed run can catch up to the current window without queuing older reminders.
-- Anchor the schedule to the first accepted payment receipt, rather than order creation.
create view public.eligible_checkout_intake_reminders with (security_invoker = true) as
select checkout.order_id, milestone.day::smallint as reminder_day, reminder_window.due_at, reminder_window.expires_at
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
cross join (values (1, 3), (3, 7), (7, 10), (10, 13), (13, 14)) as milestone(day, next_day)
cross join lateral (
  select
    payment.received_at + make_interval(hours => milestone.day * 24) as due_at,
    payment.received_at + make_interval(hours => milestone.next_day * 24) as expires_at
) as reminder_window
where checkout.payment_mode = 'live'
  and o.environment = 'stripe_live'
  and o.status = 'paid'
  and checkout.payment_status = 'paid'
  and checkout.refund_requested_at is null
  and checkout.refund_status is null
  and reminder_window.due_at <= now()
  and now() < reminder_window.expires_at
  and not exists (
    select 1
    from public.beluga_visits v
    join public.beluga_webhook_events event
      on event.master_id = v.master_id and event.environment = v.environment
    where v.order_id = checkout.order_id and v.environment = checkout.payment_mode
  );

revoke all on public.eligible_checkout_intake_reminders from public, anon, authenticated, service_role;
grant select on public.eligible_checkout_intake_reminders to service_role;

-- When mail delivery is connected, use this projection to recheck current local state.
-- Queue membership alone is not a send authorization or proof of incomplete intake.
create view public.pending_checkout_intake_reminders with (security_invoker = true) as
select reminder.order_id, reminder.reminder_day, reminder.due_at, reminder.expires_at
from public.checkout_intake_reminders reminder
join public.eligible_checkout_intake_reminders eligible
  using (order_id, reminder_day)
where reminder.sent_at is null;

revoke all on public.pending_checkout_intake_reminders from public, anon, authenticated, service_role;
grant select on public.pending_checkout_intake_reminders to service_role;

create function public.queue_checkout_intake_reminders()
returns integer
language sql security definer set search_path = ''
as $$
  with queued as (
    insert into public.checkout_intake_reminders(order_id, reminder_day, due_at, expires_at)
    select order_id, reminder_day, due_at, expires_at
    from public.eligible_checkout_intake_reminders
    on conflict (order_id, reminder_day) do nothing
    returning order_id
  )
  select count(*)::integer from queued;
$$;

revoke all on function public.queue_checkout_intake_reminders() from public, anon, authenticated, service_role;
grant execute on function public.queue_checkout_intake_reminders() to service_role;
