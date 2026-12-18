-- Keep existing claims, email triggers and test receipts. The old application
-- can still read its test-only projection during the rolling deploy.
alter table public.sandbox_beluga_cancellations rename to beluga_order_cancellations;
create view public.sandbox_beluga_cancellations with (security_invoker=true) as
  select c.order_id,c.master_id,c.outcome,c.requested_at from public.beluga_order_cancellations c
  where exists (select 1 from public.stripe_order_checkout q where q.order_id=c.order_id and q.payment_mode='test')
  with local check option;
revoke all on public.sandbox_beluga_cancellations from public, anon, authenticated, service_role;
grant select on public.sandbox_beluga_cancellations to service_role;

alter table public.beluga_order_cancellations
  alter column master_id drop not null,
  add column intake_expired boolean not null default false,
  add column api_already_processed boolean,
  add column api_outcome text check (api_outcome in ('canceled','already_canceled','resolved','uncertain')),
  add constraint checkout_visit_or_unopened_intake
    check (master_id is not null or (intake_expired and api_outcome is null)),
  add column review_reason text check (review_reason in ('pharmacy','conflict','payment','unverified')),
  add column refund_lease_until timestamptz,
  add column next_check_at timestamptz,
  add column checks integer not null default 0;
alter table public.beluga_order_cancellations
  alter column next_check_at set default now() + interval '5 minutes';
create index checkout_cancellation_due on public.beluga_order_cancellations(next_check_at)
  where next_check_at is not null;

-- Queue in the receipt transaction. Beluga does not retry failed deliveries.
-- A repeat or a callback during cancelVisit must not start another cancellation.
create function public.queue_order_cancellation()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.beluga_order_cancellations as c(order_id,master_id,next_check_at)
  select v.order_id, v.master_id, now()
  from public.beluga_visits v
  join public.stripe_order_checkout q on q.order_id = v.order_id and q.payment_mode = new.environment
  join public.orders o on o.id = q.order_id and o.environment = 'stripe_' || new.environment
  where v.master_id = new.master_id and v.environment = new.environment and q.payment_status = 'paid'
    and public.refund_actions_enabled(q.payment_mode,q.stripe_account_id)
  on conflict (order_id) do update set next_check_at = now(), checks = 0
    where c.master_id = excluded.master_id and c.next_check_at is null
      and (c.review_reason = 'unverified' or (
        -- A legacy request can receive the webhook before its API response.
        c.outcome = 'uncertain' and c.checks = 0 and c.review_reason is null and c.api_outcome is null
      ));
  return new;
end;
$$;

create trigger beluga_cancellation_receipt
after insert on public.beluga_webhook_events
for each row when (new.event = 'CONSULT_CANCELED' and not new.possible_duplicate)
execute function public.queue_order_cancellation();

-- Keep the API response separate from the final decision and cancellation email.
create function public.save_beluga_cancellation(
  p_mode text,
  p_account_id text, p_actor_id uuid, p_order_id uuid, p_master_id text, p_outcome text,
  p_already_processed boolean default null
) returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.beluga_order_cancellations
  set api_outcome = p_outcome,
      api_already_processed = p_already_processed,
      -- A request already in flight during the migration has no initial lease.
      -- Only its arriving response may start verification, never a backfill.
      next_check_at = case when checks = 0 then coalesce(next_check_at, now()) else next_check_at end
  where order_id = p_order_id and master_id = p_master_id and api_outcome is null
    and exists (select 1 from public.stripe_order_checkout where order_id = p_order_id
      and payment_mode = p_mode and stripe_account_id = p_account_id)
    and outcome = 'uncertain' and p_outcome is not null;
  if not found then raise exception 'Beluga cancellation claim does not match'; end if;
  insert into public.admin_audit_log(actor_id, action, object_type, object_id, result)
  values (p_actor_id, p_mode || '_beluga_cancellation_' || p_outcome, 'order', p_order_id::text,
    case when p_outcome = 'uncertain' then 'failure' else 'success' end);
end;
$$;

-- A short lease allows another run after a crash. Staff can still request a
-- read-only provider check after the automatic retries have stopped.
create function public.due_order_cancellations(p_mode text, p_account_id text)
returns table(order_id uuid)
language sql security definer set search_path = '' as $$
  with due as (
    select c.order_id from public.beluga_order_cancellations c
    join public.stripe_order_checkout q on q.order_id = c.order_id
    where public.refund_actions_enabled(p_mode,p_account_id) and c.next_check_at <= now() and c.outcome <> 'resolved'
      and q.payment_mode = p_mode and q.stripe_account_id = p_account_id
      and q.payment_status = 'paid' and q.refund_status is distinct from 'failed'
    order by c.next_check_at, c.order_id limit 3 for update of c skip locked
  )
  update public.beluga_order_cancellations c
  set checks = c.checks + 1,
      next_check_at = case when c.checks < 5 then now() + interval '5 minutes' end
  from due where due.order_id = c.order_id returning c.order_id;
$$;

-- A failed create is terminal. Unknown outcomes need a quiet interval before
-- the missing read starts, including after the single same-ID retry (#8).
create function public.settled_missing_visit(v public.beluga_visits, checked_at timestamptz)
returns boolean language sql immutable security invoker set search_path = '' as $$
  select v.master_id is null or coalesce((
    v.beluga_created_at is null and v.intake_confirmed_at is null and v.form_link is null
    and v.creation_error_code is distinct from 'duplicate_master_id'
    and ((v.creation_status = 'failed' and
          (v.creation_attempted_at is null or v.creation_attempted_at <= checked_at))
      or (v.creation_status = 'uncertain' and
          v.creation_attempted_at <= checked_at - interval '30 seconds'))
  ), false);
$$;
revoke all on function public.settled_missing_visit(public.beluga_visits,timestamptz)
  from public,anon,authenticated,service_role;

-- Called after fresh Visit data and Stripe reads. Serialize with webhook intake
-- and manual refunds before reserving the one full refund for this order.
create function public.reconcile_order_cancellation(
  p_mode text,
  p_order_id uuid, p_master_id text, p_account_id text, p_intent text, p_amount integer,
  p_visit text, p_payment text
) returns text language plpgsql security definer set search_path = '' as $$
declare
  visit public.beluga_visits%rowtype;
  payment public.stripe_order_checkout%rowtype;
  cancellation public.beluga_order_cancellations%rowtype;
  canceled boolean;
  concluded boolean;
  pharmacy boolean;
  submitted boolean;
  unopened boolean;
  reason text;
begin
  select * into visit from public.beluga_visits
  where master_id = p_master_id and order_id = p_order_id and environment = p_mode for update;

  select q.* into payment from public.stripe_order_checkout q
  join public.orders o on o.id = q.order_id and o.environment = 'stripe_' || p_mode
  where q.order_id = p_order_id and q.payment_mode = p_mode and q.stripe_account_id = p_account_id
    and public.refund_actions_enabled(p_mode,p_account_id)
    and o.status = q.payment_status and o.stripe_session_id is not null
    and o.stripe_payment_intent_id = p_intent and q.amount_cents = p_amount and o.total * 100 = p_amount
  for update of q, o;
  if not found or payment.payment_status not in ('paid','refunded') then return 'unavailable'; end if;

  select * into cancellation from public.beluga_order_cancellations
  where order_id = p_order_id for update;
  if not found then return 'unavailable'; end if;
  unopened := cancellation.master_id is null and cancellation.intake_expired;
  if unopened then
    if p_master_id is distinct from ('legacyrx_' || p_order_id::text) then return 'unavailable'; end if;
  elsif cancellation.master_id is distinct from p_master_id or visit.master_id is null then
    return 'unavailable';
  end if;
  if payment.payment_status = 'refunded' then return 'refunded'; end if;
  if cancellation.outcome = 'resolved' then return 'resolved'; end if;

  select coalesce(bool_or(event = 'CONSULT_CANCELED'),false),
         coalesce(bool_or(event = 'CONSULT_CONCLUDED'),false),
         coalesce(bool_or(event = 'FORM_SUBMITTED'),false),
         coalesce(bool_or(event = 'RX_WRITTEN' or event like 'PHARMACY%' or event like 'PACKAGE%'),false)
  into canceled, concluded, submitted, pharmacy
  from public.beluga_webhook_events where master_id = p_master_id and environment = p_mode;

  -- Even an already processed response is only a hint. A resolved visit
  -- never authorizes a cancellation refund. Keep inconclusive reads queued.
  if pharmacy or p_visit = 'pharmacy' then reason := 'pharmacy';
  elsif cancellation.api_outcome = 'resolved' then
    if canceled or p_visit in ('canceled','conflict','missing','submitted','incomplete') then reason := 'conflict';
    elsif p_payment = 'review' then reason := 'payment';
    elsif p_visit = 'resolved' and p_payment = 'verified'
      and coalesce(cancellation.review_reason,'unverified') = 'unverified' then
      update public.beluga_order_cancellations set outcome='resolved',review_reason=null,next_check_at=null
        where order_id=p_order_id;
      return 'resolved';
    else reason := 'unverified'; end if;
  elsif (cancellation.intake_expired and (submitted or visit.intake_confirmed_at is not null
      or p_visit = 'submitted')) or (unopened and (
      not public.settled_missing_visit(visit,cancellation.requested_at) or exists (
        select 1 from public.beluga_webhook_events where master_id=p_master_id and environment=p_mode
      )))
    or concluded or p_visit in ('resolved','conflict') or exists (
    select 1 from public.beluga_visits where order_id = p_order_id
      and environment = p_mode and master_id <> p_master_id
  ) then reason := 'conflict';
  elsif payment.refund_status = 'failed' or p_payment = 'review' or exists (
    select 1 from public.stripe_order_refunds r where r.order_id = p_order_id
      and r.status in ('succeeded','pending')
      and r.stripe_refund_id is distinct from payment.refund_id
  ) or exists (
    select 1 from public.stripe_admin_refund_requests a
    left join public.stripe_order_refunds r on r.stripe_refund_id = a.stripe_refund_id
    where a.order_id = p_order_id and a.closed_at is null and (r.status is null or r.status = 'pending')
  ) then reason := 'payment';
  elsif (unopened and p_visit is distinct from 'missing')
    or (not unopened and (visit.creation_status <> 'created' or p_visit is distinct from 'canceled'))
    or p_payment is distinct from 'verified'
    or not (unopened or canceled or cancellation.outcome = 'canceled'
      or coalesce(cancellation.api_outcome in ('canceled','already_canceled'),false))
    or not exists (
      select 1 from public.stripe_order_checkout_events where order_id = p_order_id
        and stripe_account_id = p_account_id and event_type = 'checkout.session.completed'
    ) then reason := 'unverified';
  end if;

  -- Never automatically clear a support decision on a later, less complete read.
  if cancellation.review_reason in ('pharmacy','payment','conflict') then
    reason := cancellation.review_reason;
  end if;
  -- An operator and the scheduled worker can both have seen the same pre-refund
  -- Stripe state. Only one may send the POST. A retry uses the original Stripe key.
  if reason is null and cancellation.refund_lease_until > now() then return 'processing'; end if;
  update public.beluga_order_cancellations
    set outcome = case when reason is null then 'canceled' else outcome end,
        review_reason = reason,
        refund_lease_until = case when reason is null then now() + interval '5 minutes'
                                  else refund_lease_until end,
        next_check_at = case when checks < 6 and (reason is null or reason = 'unverified')
          then now() + interval '5 minutes' end
    where order_id = p_order_id;

  if reason is not null then return reason; end if;
  perform public.claim_stripe_order_refund(p_order_id,p_account_id,p_mode);
  return 'refund';
end;
$$;

revoke all on function public.queue_order_cancellation(),
  public.due_order_cancellations(text,text),
  public.reconcile_order_cancellation(text,uuid,text,text,text,integer,text,text)
  from public, anon, authenticated, service_role;
grant execute on function public.due_order_cancellations(text,text),
  public.reconcile_order_cancellation(text,uuid,text,text,text,integer,text,text)
  to service_role;

-- Keep the existing manual balance and permission checks for support reviews.
create function public.checkout_payment_details(p_mode text, p_order_id uuid, p_account_id text)
returns jsonb
language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    'paymentIntent', o.stripe_payment_intent_id,
    'authorizedCents', case when q.payment_status='authorized' and o.status='authorized' then q.amount_cents end,
    'availableCents', balance.available_cents,
    'active', active.details,
    'intakeExpiry', coalesce(c.intake_expired,false),
    'reviewReason', case when c.order_id is null and q.payment_status = 'paid' and signals.pharmacy
      then 'pharmacy' else c.review_reason end,
    'canResumeCancellationRefund', coalesce(c.outcome = 'canceled'
      and c.review_reason is null and q.payment_status = 'paid' and q.refund_status is distinct from 'failed', false),
    'cancellation', coalesce(c.outcome, case
      when o.status = 'paid' and o.stripe_payment_intent_id is not null
        and balance.available_cents = q.amount_cents and active.details is null
        and q.refund_requested_at is null and v.master_id is not null
        and not signals.closed and not signals.pharmacy then 'ready'
      else 'unavailable'
    end)
  )
  from public.stripe_order_checkout q
  join public.orders o on o.id = q.order_id and o.environment = 'stripe_' || p_mode
  left join public.beluga_order_cancellations c on c.order_id = q.order_id
  left join lateral (
    select min(v.master_id) as master_id from public.beluga_visits v
    where v.order_id = q.order_id and v.environment = p_mode
    having count(*) = 1 and bool_and(v.creation_status = 'created')
  ) v on true
  cross join lateral (
    select coalesce(bool_or(e.event in ('CONSULT_CONCLUDED','CONSULT_CANCELED')),false) as closed,
           coalesce(bool_or(e.event = 'RX_WRITTEN' or e.event like 'PHARMACY%'
             or e.event like 'PACKAGE%'),false) as pharmacy
    from public.beluga_webhook_events e where e.master_id = v.master_id and e.environment = p_mode
  ) signals
  left join lateral (
    select jsonb_build_object('id', a.id, 'amountCents', a.amount_cents,
      'canClose', a.stripe_refund_id is null and a.created_at <= now() - interval '24 hours') as details
    from public.stripe_admin_refund_requests a
    left join public.stripe_order_refunds r on r.stripe_refund_id = a.stripe_refund_id
    where a.order_id = q.order_id and a.closed_at is null
      and (r.status is null or r.status = 'pending')
    order by a.created_at, a.id limit 1
  ) active on true
  cross join lateral (
    -- Manual refund claims read this balance under the same checkout lock as cancellation claims.
    select case when q.payment_status <> 'paid' or (
      q.refund_status is distinct from 'failed'
      and (q.refund_requested_at is not null or (c.outcome in ('uncertain', 'canceled')
          and coalesce(c.review_reason,'') not in ('pharmacy','conflict','payment')))
    ) then 0 else q.amount_cents - (
      select coalesce(sum(r.amount_cents), 0) from public.stripe_order_refunds r
      where r.order_id = q.order_id and r.status in ('pending', 'succeeded')
    ) end as available_cents
  ) balance
  where q.order_id = p_order_id and q.stripe_account_id = p_account_id and q.payment_mode = p_mode;
$$;

create or replace function public.claim_stripe_order_refund(p_order_id uuid, p_account_id text, p_mode text)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.stripe_order_checkout q join public.orders o on o.id = q.order_id
  where q.order_id = p_order_id and q.stripe_account_id = p_account_id and q.payment_mode = p_mode
    and public.refund_actions_enabled(p_mode,p_account_id)
    and o.environment='stripe_' || p_mode
    and q.payment_status in ('paid', 'refunded') and o.stripe_payment_intent_id is not null
  for update of q;
  if not found or exists (
    select 1 from public.stripe_order_refunds r
    join public.stripe_order_checkout q on q.order_id = r.order_id
    where r.order_id = p_order_id and r.amount_cents < q.amount_cents
      and r.status in ('pending', 'succeeded')
  ) or exists (
    select 1 from public.stripe_admin_refund_requests a
    left join public.stripe_order_refunds r on r.stripe_refund_id = a.stripe_refund_id
    where a.order_id = p_order_id and a.closed_at is null
      and (r.status is null or r.status = 'pending')
  ) then
    raise exception 'Only a matched confirmed payment without active partial refunds can be refunded in full';
  end if;

  -- A pending cancellation cannot authorize a full refund.
  if exists (
    select 1 from public.beluga_order_cancellations c
    where c.order_id = p_order_id and c.outcome <> 'canceled'
  ) then raise exception 'Confirm the Beluga cancellation before a full refund'; end if;

  update public.stripe_order_checkout
  set refund_requested_at = coalesce(refund_requested_at, now())
  where order_id = p_order_id;
end;
$$;

revoke all on function public.checkout_payment_details(text,uuid,text),public.save_beluga_cancellation(text,text,uuid,uuid,text,text,boolean)
  from public,anon,authenticated,service_role;
grant execute on function public.save_beluga_cancellation(text,text,uuid,uuid,text,text,boolean) to service_role;

-- Old servers call cancelVisit without checking both providers and then try
-- to refund immediately. Decline new legacy claims, even from a stale tab.
-- Keep the save RPC below for requests already sent before this migration.
create or replace function public.claim_sandbox_beluga_cancellation(
  p_actor_id uuid, p_order_id uuid, p_account_id text, p_can_start boolean
) returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform public.require_refund_operator(p_actor_id,'test',p_account_id);
  return jsonb_build_object('state','unavailable');
end;
$$;

create or replace function public.save_sandbox_beluga_cancellation(p_actor_id uuid, p_order_id uuid, p_master_id text, p_outcome text)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.save_beluga_cancellation('test',
    (select stripe_account_id from public.stripe_order_checkout where order_id=p_order_id and payment_mode='test'),
    p_actor_id,p_order_id,p_master_id,p_outcome);
end;
$$;
