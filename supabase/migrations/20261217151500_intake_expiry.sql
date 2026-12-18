-- Schedule only new, verified payments. The final reminder ends
-- at the same instant: 14 complete UTC days after the first paid receipt.
create table public.checkout_intake_expiries (
  order_id uuid primary key references public.stripe_order_checkout(order_id),
  next_check_at timestamptz,
  check_started_at timestamptz,
  checks smallint not null default 0 check (checks between 0 and 6),
  state text not null default 'waiting' check (state in (
    'waiting','unverified','submitted','superseded','conflict','pharmacy','payment','claimed'
  ))
);
create index checkout_intake_expiry_due on public.checkout_intake_expiries(next_check_at)
  where next_check_at is not null;
alter table public.checkout_intake_expiries enable row level security;
revoke all on public.checkout_intake_expiries from public,anon,authenticated,service_role;
grant select on public.checkout_intake_expiries to service_role;

create function public.checkout_window_end(p_start timestamptz)
returns timestamptz language sql immutable strict security invoker set search_path = '' as $$
  select max(expires_at) from public.checkout_intake_reminder_windows(p_start);
$$;

create function public.checkout_intake_deadline(p_order_id uuid,p_account_id text)
returns timestamptz language sql stable security invoker set search_path = '' as $$
  select public.checkout_window_end(min(received_at))
  from public.stripe_order_checkout_events
  where order_id = p_order_id and stripe_account_id = p_account_id
    and event_type = 'checkout.session.completed';
$$;

create function public.schedule_intake_expiry()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  deadline timestamptz := public.checkout_intake_deadline(new.order_id,new.stripe_account_id);
begin
  if deadline is not null and public.refund_actions_enabled(new.payment_mode,new.stripe_account_id) then
    insert into public.checkout_intake_expiries(order_id,next_check_at)
      values(new.order_id, deadline) on conflict (order_id) do nothing;
  end if;
  return new;
end;
$$;
create trigger checkout_intake_paid after update of payment_status on public.stripe_order_checkout
for each row when (new.payment_status = 'paid'
  and old.payment_status in ('pending','expired','authorized'))
execute function public.schedule_intake_expiry();

-- A first form click must serialize with the decision to expire an unopened
-- order. The application always saves the visit before sending a create POST.
create function public.guard_expired_intake()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.stripe_order_checkout
    where order_id = new.order_id and payment_mode = new.environment for update;
  if found and (exists (select 1 from public.stripe_order_checkout where order_id=new.order_id
    and payment_status in ('authorized','released')) or exists (
    select 1 from public.beluga_order_cancellations
      where order_id = new.order_id and intake_expired
  )) then raise exception 'This intake has expired'; end if;
  return new;
end;
$$;
create trigger protect_expired_checkout_intake before insert or update of order_id,environment,creation_status,creation_attempted_at,creation_retry_attempted on public.beluga_visits
for each row when (new.order_id is not null)
execute function public.guard_expired_intake();

create function public.due_intake_expiries(p_mode text,p_account_id text)
returns table(order_id uuid) language sql security definer set search_path = '' as $$
  with due as (
    select x.order_id, (q.payment_status <> 'paid' or q.refund_requested_at is not null
      or exists (select 1 from public.beluga_order_cancellations c where c.order_id = x.order_id)
      or exists (
        select 1 from public.beluga_visits v where v.order_id = x.order_id and v.environment = p_mode
          and (v.intake_confirmed_at is not null or exists (
            select 1 from public.beluga_webhook_events e where e.master_id = v.master_id
              and e.environment = p_mode and e.event in ('FORM_SUBMITTED','CONSULT_CONCLUDED','CONSULT_CANCELED')
          ))
      )) as finished
    from public.checkout_intake_expiries x
    join public.stripe_order_checkout q on q.order_id = x.order_id
    where public.refund_actions_enabled(p_mode,p_account_id) and x.next_check_at <= now() and x.checks < 6 and x.state in ('waiting','unverified')
      and q.stripe_account_id = p_account_id and q.payment_mode = p_mode
    order by x.next_check_at,x.order_id limit 3 for update of x skip locked
  ), leased as (
    update public.checkout_intake_expiries x
      set checks = x.checks + 1, check_started_at = now(),
          state = case when due.finished then 'superseded' else x.state end,
          next_check_at = case when not due.finished and x.checks < 5 then now() + interval '5 minutes' end
    from due where due.order_id = x.order_id returning x.order_id,x.state
  )
  select order_id from leased where state <> 'superseded';
$$;

-- A lease authorizes a read only. Recheck the deadline, payment, visit and
-- any receipts that committed while the provider requests were in flight.
create function public.claim_intake_expiry(
  p_mode text,
  p_order_id uuid,p_master_id text,p_account_id text,p_intent text,p_amount integer,
  p_visit text,p_payment text
) returns text language plpgsql security definer set search_path = '' as $$
declare
  visit public.beluga_visits%rowtype;
  payment public.stripe_order_checkout%rowtype;
  job public.checkout_intake_expiries%rowtype;
  deadline timestamptz;
  decision text;
begin
  if p_master_id is distinct from ('legacyrx_' || p_order_id::text) then return 'unavailable'; end if;
  select * into visit from public.beluga_visits
    where master_id = p_master_id and order_id = p_order_id and environment = p_mode for update;
  select q.* into payment from public.stripe_order_checkout q
    join public.orders o on o.id = q.order_id and o.environment = 'stripe_' || p_mode and o.status = 'paid'
    where q.order_id = p_order_id and q.payment_mode = p_mode and q.stripe_account_id = p_account_id
      and public.refund_actions_enabled(p_mode,p_account_id)
      and q.payment_status = 'paid' and q.amount_cents = p_amount and o.total * 100 = p_amount
      and o.stripe_payment_intent_id = p_intent and o.stripe_session_id is not null for update of q,o;
  if not found then return 'unavailable'; end if;
  select * into job from public.checkout_intake_expiries where order_id = p_order_id for update;
  if not found or job.state not in ('waiting','unverified') or job.checks = 0 then return 'unavailable'; end if;
  deadline := public.checkout_intake_deadline(p_order_id,p_account_id);
  if deadline is null or deadline > now() then return 'unavailable'; end if;

  if exists (select 1 from public.beluga_order_cancellations where order_id = p_order_id) then
    decision := 'superseded';
  elsif visit.intake_confirmed_at is not null or exists (
    select 1 from public.beluga_webhook_events where master_id = p_master_id
      and environment = p_mode and event = 'FORM_SUBMITTED'
  ) then decision := 'submitted';
  elsif exists (
    select 1 from public.beluga_visits where environment = p_mode
      and (order_id = p_order_id or master_id = p_master_id) and master_id is distinct from visit.master_id
  ) then decision := 'conflict';
  elsif p_visit = 'submitted' and visit.creation_status = 'created' then
    update public.beluga_visits set intake_confirmed_at = now(), form_link = null
      where master_id = p_master_id and intake_confirmed_at is null;
    decision := 'submitted';
  elsif p_visit = 'pharmacy' or exists (
    select 1 from public.beluga_webhook_events where master_id = p_master_id and environment = p_mode
      and (event = 'RX_WRITTEN' or event like 'PHARMACY%' or event like 'PACKAGE%')
  ) then decision := 'pharmacy';
  elsif p_visit = 'missing' and (visit.creation_status='created' or visit.beluga_created_at is not null
    or visit.creation_error_code='duplicate_master_id' or exists (
      select 1 from public.beluga_webhook_events where master_id=p_master_id and environment=p_mode
    )) then decision := 'conflict';
  elsif p_visit = 'conflict' or exists (
    select 1 from public.beluga_webhook_events where master_id = p_master_id and environment = p_mode
      and event in ('CONSULT_CONCLUDED','CONSULT_CANCELED')
  ) then decision := 'conflict';
  elsif payment.refund_requested_at is not null or payment.refund_status is not null or p_payment = 'review'
    or exists (select 1 from public.stripe_order_refunds where order_id = p_order_id)
    or exists (select 1 from public.stripe_admin_refund_requests where order_id = p_order_id and closed_at is null)
    then decision := 'payment';
  elsif p_payment is distinct from 'verified' or not coalesce(
    (visit.creation_status = 'created' and p_visit = 'incomplete')
    or (p_visit = 'missing' and public.settled_missing_visit(visit,job.check_started_at)),false
  ) then decision := 'unverified';
  else
    -- Both cases use the existing single cancellation and full-refund claim.
    -- A missing visit needs a second not-found check, never a cancel POST.
    insert into public.beluga_order_cancellations(order_id,master_id,intake_expired)
      values (p_order_id,case when p_visit <> 'missing' then visit.master_id end,true);
    insert into public.admin_audit_log(actor_id,action,object_type,object_id,result)
      values(null,'request_' || p_mode || '_intake_expiry','order',p_order_id::text,'success');
    decision := 'claimed';
  end if;
  update public.checkout_intake_expiries set state = decision,
    next_check_at = case when decision = 'unverified' and checks < 6 then now() + interval '5 minutes' end
    where order_id = p_order_id;
  if decision = 'claimed' then
    return case when p_visit = 'missing' then 'unopened' else 'cancel' end;
  end if;
  return decision;
end;
$$;

revoke all on function public.checkout_window_end(timestamptz), public.checkout_intake_deadline(uuid,text), public.schedule_intake_expiry(),
  public.guard_expired_intake(), public.due_intake_expiries(text,text),
  public.claim_intake_expiry(text,uuid,text,text,text,integer,text,text)
  from public,anon,authenticated,service_role;
grant execute on function public.claim_intake_expiry(text,uuid,text,text,text,integer,text,text)
  to service_role;
