-- Local QA fixture. Apply to local Supabase after the application migrations.
-- Run npm run qa:checkout-email -- --order-id <local-sandbox-order-uuid> with local Supabase credentials.
create table public.sandbox_checkout_email_deliveries (
  id uuid not null default gen_random_uuid() unique,
  order_id uuid not null references public.stripe_order_checkout(order_id),
  notification text not null,
  attempts integer not null check (attempts between 1 and 5),
  next_attempt_at timestamptz not null,
  mailpit_id text,
  sent_at timestamptz,
  last_failure_at timestamptz,
  primary key (order_id, notification)
);

alter table public.sandbox_checkout_email_deliveries enable row level security;
revoke all on public.sandbox_checkout_email_deliveries from public, anon, authenticated, service_role;
grant select on public.sandbox_checkout_email_deliveries to service_role;

create function public.claim_sandbox_checkout_emails(p_order_id uuid)
returns table (id uuid, notification text, attempts integer)
language sql security definer set search_path = '' as $$
  with paid as (
    select q.order_id, q.payment_status, q.refund_requested_at, q.refund_status, o.status,
      min(e.received_at) as paid_at
    from public.stripe_order_checkout q
    join public.orders o on o.id = q.order_id and o.environment = 'stripe_test'
    join public.stripe_order_checkout_events e on e.order_id = q.order_id
      and e.stripe_account_id = q.stripe_account_id and e.event_type = 'checkout.session.completed'
    where q.order_id = p_order_id and q.payment_mode = 'test' and q.payment_status in ('paid', 'refunded')
    group by q.order_id, o.status
  ), eligible as (
    select order_id, 'payment' as notification from paid
    union all
    select p.order_id, 'cancellation' from paid p
    join public.sandbox_beluga_cancellations c on c.order_id = p.order_id and c.outcome = 'canceled'
    union all
    select p.order_id, 'refund:' || r.stripe_refund_id from paid p
    join public.stripe_order_refunds r on r.order_id = p.order_id and r.status = 'succeeded'
    union all
    select p.order_id, 'reminder:' || reminder_window.reminder_day from paid p
    cross join lateral public.checkout_intake_reminder_windows(p.paid_at) reminder_window
    where p.status = 'paid' and p.payment_status = 'paid'
      and p.refund_requested_at is null and p.refund_status is null
      and reminder_window.due_at <= now() and now() < reminder_window.expires_at
      -- A reserved visit can have a submitted form even without a receipt.
      and not exists (select 1 from public.beluga_visits v where v.order_id = p.order_id)
      and not exists (
        select 1 from public.stripe_order_refunds r where r.order_id = p.order_id
          and r.status in ('pending', 'succeeded')
      )
  )
  insert into public.sandbox_checkout_email_deliveries as delivery
    (order_id, notification, attempts, next_attempt_at)
  select e.order_id, e.notification, 1, now() + interval '5 minutes' from eligible e
  where not exists (
    select 1 from public.sandbox_checkout_email_deliveries prior
    where prior.order_id = e.order_id and prior.notification = e.notification
      and (prior.sent_at is not null or prior.next_attempt_at > now() or prior.attempts >= 5)
  )
  order by e.notification
  limit 10
  on conflict on constraint sandbox_checkout_email_deliveries_pkey do update set
    attempts = delivery.attempts + 1, next_attempt_at = excluded.next_attempt_at
  where delivery.sent_at is null and delivery.next_attempt_at <= now() and delivery.attempts < 5
  returning delivery.id, delivery.notification, delivery.attempts;
$$;

create function public.finish_sandbox_checkout_email(p_id uuid, p_attempt integer, p_mailpit_id text default null)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.sandbox_checkout_email_deliveries
  set mailpit_id = nullif(p_mailpit_id, ''),
    sent_at = case when nullif(p_mailpit_id, '') is not null then now() end,
    last_failure_at = case when nullif(p_mailpit_id, '') is null then now() else last_failure_at end
  where id = p_id and attempts = p_attempt and sent_at is null;
  if not found then raise exception 'Email delivery attempt no longer matches'; end if;
end;
$$;

revoke all on function public.claim_sandbox_checkout_emails(uuid),
  public.finish_sandbox_checkout_email(uuid,integer,text)
  from public, anon, authenticated, service_role;
grant execute on function public.claim_sandbox_checkout_emails(uuid),
  public.finish_sandbox_checkout_email(uuid,integer,text) to service_role;
