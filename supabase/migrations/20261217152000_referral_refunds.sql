-- Only verified referral receipts enter this queue. Keep clinical evidence out of Stripe metadata.
create table public.checkout_referral_refunds (
  order_id uuid primary key references public.stripe_order_checkout(order_id),
  master_id text not null unique references public.beluga_visits(master_id),
  operation_id uuid not null unique default gen_random_uuid(),
  covered_by_prior_refunds boolean not null default false,
  amount_cents integer check (amount_cents > 0),
  claimed_at timestamptz,
  lease_until timestamptz,
  stripe_refund_id text unique references public.stripe_order_refunds(stripe_refund_id),
  review_reason text check (review_reason in ('policy','conflict','pharmacy','payment','unverified')),
  next_check_at timestamptz default now(),
  checks integer not null default 0,
  check ((claimed_at is null) = (amount_cents is null)),
  check (stripe_refund_id is null or claimed_at is not null)
);
alter table public.checkout_referral_refunds enable row level security;
revoke all on public.checkout_referral_refunds from public, anon, authenticated, service_role;
grant select on public.checkout_referral_refunds to service_role;
create index checkout_referral_due on public.checkout_referral_refunds(next_check_at)
  where next_check_at is not null;

create function public.queue_checkout_referral()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.checkout_referral_refunds (order_id, master_id)
  select v.order_id, v.master_id
  from public.beluga_visits v
  join public.stripe_order_checkout q on q.order_id = v.order_id and q.payment_mode = new.environment
  join public.orders o on o.id = q.order_id and o.environment = 'stripe_' || new.environment
  where v.master_id = new.master_id and v.environment = new.environment and q.payment_status = 'paid'
    and public.refund_actions_enabled(q.payment_mode,q.stripe_account_id)
  on conflict (order_id) do nothing;
  return new;
end;
$$;
create trigger beluga_referral_receipt
after insert on public.beluga_webhook_events
for each row when (not new.possible_duplicate
  and new.event = 'CONSULT_CONCLUDED' and new.payload ->> 'visitOutcome' = 'referred')
execute function public.queue_checkout_referral();

-- Lease bounded batches independently, so no one queue can starve the others.
create function public.due_checkout_refunds(p_mode text, p_account_id text)
returns table(order_id uuid, kind text)
language sql security definer set search_path = '' as $$
  with holds as (
    select q.order_id from public.stripe_order_checkout q
    where public.refund_actions_enabled(p_mode,p_account_id)
      and q.payment_mode=p_mode and q.stripe_account_id=p_account_id
      and q.payment_status='authorized' and q.authorization_check_at<=now()
    order by q.authorization_check_at,q.order_id limit 3 for update skip locked
  ), checked as (
    update public.stripe_order_checkout q set authorization_check_at=least(
      now()+interval '1 hour',
      case when public.checkout_window_end(q.authorized_at)>now()
        then public.checkout_window_end(q.authorized_at) end)
    from holds where holds.order_id=q.order_id returning q.order_id
  ), due as (
    select f.order_id from public.checkout_referral_refunds f
    join public.stripe_order_checkout q on q.order_id = f.order_id
    where public.refund_actions_enabled(p_mode,p_account_id) and f.next_check_at <= now() and q.payment_mode = p_mode
      and q.stripe_account_id = p_account_id and q.payment_status = 'paid'
    order by f.next_check_at, f.order_id limit 3 for update of f skip locked
  ), leased as (
    update public.checkout_referral_refunds f
      set checks = f.checks + 1,
          next_check_at = case when f.checks < 5 then now() + interval '5 minutes' end
    from due where due.order_id = f.order_id returning f.order_id
  )
  select order_id, 'authorization' from checked
  union all
  select order_id, 'referral' from leased
  union all
  select order_id, 'cancellation' from public.due_order_cancellations(p_mode,p_account_id)
  union all
  select order_id, 'expiry' from public.due_intake_expiries(p_mode,p_account_id);
$$;

-- Lock in the same order as cancellation reconciliation. Re-read all evidence
-- after the external checks, including late receipts and manual refund claims.
create function public.claim_referral_refund(
  p_mode text,
  p_order_id uuid, p_master_id text, p_account_id text, p_intent text, p_amount integer,
  p_version text, p_fee integer, p_visit text, p_payment text, p_prior_refunds jsonb
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  visit public.beluga_visits%rowtype;
  payment public.stripe_order_checkout%rowtype;
  job public.checkout_referral_refunds%rowtype;
  cancellation public.beluga_order_cancellations%rowtype;
  reason text;
  prior_refunds jsonb;
  remaining integer;
  unsettled boolean;
  referred boolean;
  conflicting boolean;
  pharmacy boolean;
begin
  select * into visit from public.beluga_visits
    where master_id = p_master_id and order_id = p_order_id and environment = p_mode for update;
  if not found then return jsonb_build_object('state','unavailable'); end if;
  select q.* into payment from public.stripe_order_checkout q
    join public.orders o on o.id = q.order_id and o.environment = 'stripe_' || p_mode
    where q.order_id = p_order_id and q.payment_mode = p_mode and q.stripe_account_id = p_account_id
      and public.refund_actions_enabled(p_mode,p_account_id)
      and o.stripe_payment_intent_id = p_intent and o.stripe_session_id is not null
      and q.amount_cents = p_amount and o.total * 100 = p_amount
      and q.payment_status = 'paid' and o.status = 'paid' for update of q, o;
  if not found then return jsonb_build_object('state','unavailable'); end if;

  select * into job from public.checkout_referral_refunds
    where order_id = p_order_id and master_id = p_master_id for update;
  if not found then return jsonb_build_object('state','unavailable'); end if;
  if job.stripe_refund_id is not null or job.covered_by_prior_refunds then return jsonb_build_object('state','recorded'); end if;
  if job.review_reason in ('conflict','policy','pharmacy','payment') then
    return jsonb_build_object('state',job.review_reason);
  end if;

  select * into cancellation from public.beluga_order_cancellations
    where order_id = p_order_id for update;
  select bool_or(event = 'CONSULT_CONCLUDED' and payload ->> 'visitOutcome' = 'referred'),
         bool_or(event = 'CONSULT_CANCELED' or
           (event = 'CONSULT_CONCLUDED' and payload ->> 'visitOutcome' is distinct from 'referred')),
         bool_or(event = 'RX_WRITTEN' or event like 'PHARMACY%' or event like 'PACKAGE%')
  into referred, conflicting, pharmacy
  from public.beluga_webhook_events where master_id = p_master_id and environment = p_mode;

  -- Compare IDs and amounts, not just totals. No new payment action may
  -- overlap an unconfirmed refund or reuse an old key for a different amount.
  select coalesce(jsonb_object_agg(stripe_refund_id, amount_cents), '{}'::jsonb),
         p_amount - p_fee - coalesce(sum(amount_cents), 0),
         coalesce(bool_or(status <> 'succeeded'), false)
    into prior_refunds, remaining, unsettled
    from public.stripe_order_refunds where order_id = p_order_id;

  if pharmacy or p_visit = 'pharmacy' then reason := 'pharmacy';
  elsif conflicting or p_visit in ('canceled','conflict') or exists (
    select 1 from public.beluga_visits where order_id = p_order_id and environment = p_mode
      and master_id <> p_master_id
  ) then reason := 'conflict';
  -- A referral can arrive before cancelVisit responds. Only an explicit
  -- "resolved" for this visit rules out cancellation as a competing action.
  elsif cancellation.order_id is not null and cancellation.master_id is distinct from p_master_id
    then reason := 'conflict';
  elsif cancellation.outcome = 'uncertain' and (cancellation.api_outcome is null
    or (cancellation.api_outcome = 'resolved' and coalesce(cancellation.review_reason,'unverified')='unverified'))
    then reason := 'unverified';
  elsif cancellation.order_id is not null and (cancellation.outcome <> 'resolved'
    or cancellation.api_outcome is distinct from 'resolved') then reason := 'conflict';
  elsif payment.refund_policy_accepted_at is null or payment.refund_policy_version is distinct from p_version
    or payment.consultation_fee_cents is distinct from p_fee or p_fee is null or p_fee <= 0
    or p_fee >= p_amount or not exists (
      select 1 from public.stripe_order_checkout_events where order_id = p_order_id
        and stripe_account_id = p_account_id and event_type = 'checkout.session.completed'
        and received_at >= payment.refund_policy_accepted_at
    ) then reason := 'policy';
  elsif p_payment = 'review' or payment.refund_requested_at is not null
    or payment.refund_status is not null or unsettled or remaining < 0
    or (p_payment = 'verified' and p_prior_refunds is distinct from prior_refunds)
    or exists (
      select 1 from public.stripe_admin_refund_requests a
        left join public.stripe_order_refunds r on r.stripe_refund_id = a.stripe_refund_id
          and r.order_id = a.order_id and r.amount_cents = a.amount_cents
      where a.order_id = p_order_id and a.closed_at is null and r.status is distinct from 'succeeded'
    ) or job.claimed_at <= now() - interval '23 hours'
      or (job.amount_cents is not null and job.amount_cents <> remaining)
    then reason := 'payment';
  elsif referred is not true or visit.creation_status <> 'created' or p_visit is distinct from 'resolved'
    or p_payment is distinct from 'verified' then reason := 'unverified';
  end if;

  if reason is not null then
    update public.checkout_referral_refunds set review_reason = reason,
      next_check_at = case when reason = 'unverified' and checks < 6 then now() + interval '5 minutes' end
    where order_id = p_order_id;
    return jsonb_build_object('state',reason);
  end if;
  if remaining = 0 then
    update public.checkout_referral_refunds
      set covered_by_prior_refunds = true, review_reason = null, next_check_at = null
      where order_id = p_order_id;
    return jsonb_build_object('state','recorded');
  end if;
  if job.lease_until > now() then return jsonb_build_object('state','processing'); end if;

  update public.checkout_referral_refunds
    set claimed_at = coalesce(claimed_at, now()), lease_until = now() + interval '5 minutes',
        amount_cents = remaining,
        review_reason = null,
        next_check_at = case when checks < 6 then now() + interval '5 minutes' end
    where order_id = p_order_id returning * into job;
  return jsonb_build_object('state','refund','operationId',job.operation_id,
    'amountCents',job.amount_cents,'createdAt',job.claimed_at);
end;
$$;

-- Both a Stripe callback and the original API response may arrive first.
-- Update the shared ledger (including its email trigger) in this transaction.
create function public.save_referral_refund(
  p_mode text,
  p_order_id uuid, p_account_id text, p_payment_intent_id text, p_amount_cents integer,
  p_currency text, p_refund_id text, p_refund_status text, p_operation_id uuid
) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.stripe_order_checkout where order_id = p_order_id
    and payment_mode = p_mode and stripe_account_id = p_account_id for update;
  if not found then raise exception 'payment not found'; end if;
  perform 1 from public.checkout_referral_refunds where order_id = p_order_id
    and operation_id = p_operation_id and amount_cents = p_amount_cents and claimed_at is not null
    and (stripe_refund_id is null or stripe_refund_id = p_refund_id) for update;
  if not found then raise exception 'Refund does not match the operation'; end if;

  perform public.save_stripe_order_refund(p_order_id,p_account_id,p_mode,p_payment_intent_id,
    p_amount_cents,p_currency,p_refund_id,p_refund_status);
  update public.checkout_referral_refunds f set stripe_refund_id = p_refund_id,
    next_check_at = case when r.status = 'pending' and f.checks < 6 then now() + interval '5 minutes' end,
    review_reason = case when r.status = 'failed' then 'payment' end
  from public.stripe_order_refunds r where r.stripe_refund_id = p_refund_id and f.order_id = p_order_id;
end;
$$;

-- Manual and automatic claims use the same checkout lock. Whichever reserves
-- the payment first has priority until its outcome is known.
create function public.admin_refund_payment(p_mode text, p_order_id uuid, p_account_id text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select public.checkout_payment_details(p_mode,p_order_id,p_account_id)
    || coalesce((
      select jsonb_build_object('expiryReview',case when x.state = 'waiting' then 'unverified' else x.state end)
      from public.checkout_intake_expiries x
      where x.order_id = p_order_id and x.next_check_at is null and x.state in ('waiting','unverified','payment','conflict','pharmacy')
    ),'{}'::jsonb)
    || coalesce((
      select jsonb_build_object('referralStatus',
        case when f.covered_by_prior_refunds then 'succeeded'
          when r.status is not null then r.status
          when f.review_reason is not null then f.review_reason
          when f.next_check_at is null then 'unverified'
          when f.claimed_at is not null then 'processing' else 'queued' end)
        || case when r.status is null and f.claimed_at is not null
          then jsonb_build_object('availableCents',0) else '{}'::jsonb end
      from public.checkout_referral_refunds f
      left join public.stripe_order_refunds r on r.stripe_refund_id = f.stripe_refund_id
      where f.order_id = p_order_id
    ),'{}'::jsonb)
  where public.refund_actions_enabled(p_mode,p_account_id);
$$;

-- The legacy full-refund operation has a separate claim path. Its first
-- reservation must not overlap an unconfirmed automatic payment operation.
create function public.prevent_overlapping_refund()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (
    select 1 from public.checkout_referral_refunds f
    where f.order_id = new.order_id and f.claimed_at is not null and f.stripe_refund_id is null
  ) then raise exception 'Automatic refund pending'; end if;
  return new;
end;
$$;
create trigger checkout_refund_operation_guard
before update of refund_requested_at on public.stripe_order_checkout
for each row when (old.refund_requested_at is null
  and new.refund_requested_at is not null)
execute function public.prevent_overlapping_refund();

revoke all on function public.queue_checkout_referral(),
  public.prevent_overlapping_refund(),
  public.due_checkout_refunds(text,text),
  public.claim_referral_refund(text,uuid,text,text,text,integer,text,integer,text,text,jsonb),
  public.save_referral_refund(text,uuid,text,text,integer,text,text,text,uuid),
  public.admin_refund_payment(text,uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.due_checkout_refunds(text,text),
  public.claim_referral_refund(text,uuid,text,text,text,integer,text,integer,text,text,jsonb),
  public.save_referral_refund(text,uuid,text,text,integer,text,text,text,uuid),
  public.admin_refund_payment(text,uuid,text) to service_role;
