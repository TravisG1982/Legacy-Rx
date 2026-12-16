create table public.checkout_email_deliveries (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.stripe_order_checkout(order_id),
  kind text not null check (kind in ('payment', 'cancellation', 'refund', 'reminder')),
  source_key text not null default '',
  status text not null default 'queued'
    check (status in ('queued', 'sending', 'sent', 'failed', 'uncertain', 'skipped')),
  attempts integer not null default 0 check (attempts between 0 and 5),
  created_at timestamptz not null default now(),
  available_at timestamptz not null default now(),
  provider_message_id text,
  sent_at timestamptz,
  last_error text,
  last_error_at timestamptz,
  constraint checkout_email_delivery_once unique (order_id, kind, source_key)
);

create index checkout_email_deliveries_due_idx
  on public.checkout_email_deliveries (available_at, created_at, id)
  where status in ('queued', 'sending');

alter table public.checkout_email_deliveries enable row level security;
revoke all on public.checkout_email_deliveries from public, anon, authenticated, service_role;
grant select on public.checkout_email_deliveries to service_role;

-- Queue messages in the same transaction as the verified state change.
-- There is no historical backfill and no network call inside these triggers.
create function public.enqueue_checkout_email()
returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  source_key text := '';
  available_at timestamptz := now();
begin
  if tg_argv[0] = 'payment' then
    if not exists (
      select 1 from public.stripe_order_checkout_events e
      where e.order_id = new.order_id and e.stripe_account_id = new.stripe_account_id
        and e.event_type = 'checkout.session.completed'
    ) then return new; end if;
  elsif tg_argv[0] = 'refund' then
    source_key := new.stripe_refund_id;
  elsif tg_argv[0] = 'reminder' then
    source_key := new.reminder_day::text;
    available_at := greatest(now(), new.due_at);
  end if;
  insert into public.checkout_email_deliveries(order_id, kind, source_key, available_at)
  values (new.order_id, tg_argv[0], source_key, available_at)
  on conflict on constraint checkout_email_delivery_once do nothing;
  return new;
end;
$$;

create trigger checkout_payment_email
after update of payment_status on public.stripe_order_checkout
for each row when (new.payment_status = 'paid' and old.payment_status is distinct from new.payment_status)
execute function public.enqueue_checkout_email('payment');

create trigger checkout_cancellation_email
after update of outcome on public.sandbox_beluga_cancellations
for each row when (new.outcome = 'canceled' and old.outcome is distinct from new.outcome)
execute function public.enqueue_checkout_email('cancellation');

create trigger checkout_refund_email
after insert or update of status on public.stripe_order_refunds
for each row when (new.status = 'succeeded')
execute function public.enqueue_checkout_email('refund');

create trigger checkout_reminder_email
after insert on public.checkout_intake_reminders
for each row when (new.sent_at is null)
execute function public.enqueue_checkout_email('reminder');

create function public.claim_checkout_email(p_mode text, p_order_id uuid default null)
returns table (id uuid, kind text, attempts integer, recipient text, status text)
language plpgsql security definer set search_path = '' as $$
begin
  if p_mode is null or p_mode not in ('test', 'live') or (p_mode = 'test' and p_order_id is null) then
    raise exception 'Specify an order when claiming Sandbox mail';
  end if;

  -- A crashed sender might already have handed the message to the provider.
  -- Keep that attempt for reconciliation instead of sending it a second time.
  with expired as (
    select d.id
    from public.checkout_email_deliveries d
    join public.stripe_order_checkout q on q.order_id = d.order_id
    where d.status = 'sending' and d.available_at <= now()
      and q.payment_mode = p_mode and (p_order_id is null or d.order_id = p_order_id)
    for update of d skip locked
  )
  update public.checkout_email_deliveries d
  set status = 'uncertain', last_error = 'attempt_expired', last_error_at = now()
  from expired where d.id = expired.id;

  return query
  with candidate as (
    select d.id, o.email, (
      d.kind <> 'reminder' or (
        q.payment_status = 'paid' and o.status = 'paid'
        and q.refund_requested_at is null and q.refund_status is null
        and exists (
          select 1 from public.checkout_intake_reminders r
          where r.order_id = d.order_id and r.reminder_day::text = d.source_key
            and r.sent_at is null and r.due_at <= now() and r.expires_at > now()
        )
        -- A visit can have a submitted form even when its webhook is missing.
        and not exists (select 1 from public.beluga_visits v
          where v.order_id = d.order_id and v.environment = q.payment_mode)
        and not exists (select 1 from public.stripe_order_refunds r
          where r.order_id = d.order_id and r.status in ('pending', 'succeeded'))
      )
    ) as eligible
    from public.checkout_email_deliveries d
    join public.stripe_order_checkout q on q.order_id = d.order_id
    join public.orders o on o.id = d.order_id and o.environment = 'stripe_' || q.payment_mode
    where d.status = 'queued' and d.available_at <= now() and q.payment_mode = p_mode
      and (p_order_id is null or d.order_id = p_order_id)
    order by d.available_at, d.created_at, d.id
    limit 1
    for update of d skip locked
  )
  update public.checkout_email_deliveries d
  set status = case when candidate.eligible then 'sending' else 'skipped' end,
    attempts = d.attempts + candidate.eligible::integer,
    available_at = now() + interval '5 minutes'
  from candidate where d.id = candidate.id
  returning d.id, d.kind, d.attempts, case when candidate.eligible then candidate.email end, d.status;
end;
$$;

create function public.finish_checkout_email(
  p_id uuid, p_attempt integer, p_result text, p_provider_message_id text default null
)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  delivery public.checkout_email_deliveries;
begin
  if p_result is null or p_result not in ('accepted', 'not_sent', 'unconfirmed')
    or (p_result = 'accepted' and nullif(btrim(p_provider_message_id), '') is null) then
    raise exception 'Invalid email attempt result';
  end if;

  update public.checkout_email_deliveries d
  set status = case p_result
      when 'accepted' then 'sent'
      when 'unconfirmed' then 'uncertain'
      else case when d.attempts < 5 then 'queued' else 'failed' end
    end,
    sent_at = case when p_result = 'accepted' then now() end,
    provider_message_id = case when p_result = 'accepted' then p_provider_message_id end,
    available_at = case when p_result = 'not_sent' then now() + interval '5 minutes' else d.available_at end,
    last_error = case when p_result = 'accepted' then d.last_error else p_result end,
    last_error_at = case when p_result = 'accepted' then d.last_error_at else now() end
  where d.id = p_id and d.attempts = p_attempt and (
    d.status = 'sending'
    or (p_result = 'accepted' and d.status = 'uncertain')
  )
  returning d.* into delivery;

  if not found then
    -- A repeated acknowledgement can follow a lost response to the original update.
    if p_result = 'accepted' and exists (
      select 1 from public.checkout_email_deliveries d
      where d.id = p_id and d.attempts = p_attempt and d.status = 'sent'
        and d.provider_message_id = p_provider_message_id
    ) then
      return;
    end if;
    raise exception 'Email delivery attempt no longer matches';
  end if;

  if delivery.status = 'sent' and delivery.kind = 'reminder' then
    update public.checkout_intake_reminders r
    set sent_at = delivery.sent_at
    where r.order_id = delivery.order_id and r.reminder_day::text = delivery.source_key;
  end if;
end;
$$;

revoke all on function public.enqueue_checkout_email(),
  public.claim_checkout_email(text, uuid), public.finish_checkout_email(uuid, integer, text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.claim_checkout_email(text, uuid),
  public.finish_checkout_email(uuid, integer, text, text) to service_role;
