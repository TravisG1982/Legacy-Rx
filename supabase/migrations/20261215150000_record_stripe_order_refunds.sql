create table public.stripe_order_refunds (
  stripe_refund_id text primary key,
  order_id uuid not null references public.stripe_order_checkout(order_id),
  amount_cents integer not null check (amount_cents > 0),
  status text not null check (status in ('pending', 'succeeded', 'failed')),
  updated_at timestamptz not null default now()
);

create index stripe_order_refunds_order_idx on public.stripe_order_refunds (order_id);
alter table public.stripe_order_refunds enable row level security;
revoke all on public.stripe_order_refunds from public, anon, authenticated, service_role;
grant select on public.stripe_order_refunds to service_role;

-- The earlier full-refund operation stored one provider refund ID per checkout.
insert into public.stripe_order_refunds (stripe_refund_id, order_id, amount_cents, status)
select refund_id, order_id, amount_cents, refund_status
from public.stripe_order_checkout
where refund_id is not null and refund_status is not null;

create or replace function public.claim_stripe_order_refund(p_order_id uuid, p_account_id text, p_mode text)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.stripe_order_checkout q join public.orders o on o.id = q.order_id
  where q.order_id = p_order_id and q.stripe_account_id = p_account_id and q.payment_mode = p_mode
    and q.payment_status in ('paid', 'refunded') and o.stripe_payment_intent_id is not null
  for update of q;
  if not found or exists (
    select 1 from public.stripe_order_refunds r
    join public.stripe_order_checkout q on q.order_id = r.order_id
    where r.order_id = p_order_id and r.amount_cents < q.amount_cents
      and r.status in ('pending', 'succeeded')
  ) then
    raise exception 'Only a matched confirmed payment without active partial refunds can be refunded in full';
  end if;
  update public.stripe_order_checkout
  set refund_requested_at = coalesce(refund_requested_at, now())
  where order_id = p_order_id;
end;
$$;

create or replace function public.save_stripe_order_refund(
  p_order_id uuid, p_account_id text, p_mode text, p_payment_intent_id text, p_amount_cents integer,
  p_currency text, p_refund_id text, p_refund_status text
)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  payment public.stripe_order_checkout%rowtype;
  recorded_status text;
  full_charge boolean;
  refunded boolean;
begin
  select q.* into payment
  from public.stripe_order_checkout q join public.orders o on o.id = q.order_id
  where o.id = p_order_id and q.stripe_account_id = p_account_id and q.payment_mode = p_mode
    and q.payment_status in ('paid', 'refunded')
    and o.stripe_payment_intent_id = p_payment_intent_id and p_currency = 'usd'
  for update of q;

  if not found or p_amount_cents is null or p_amount_cents <= 0 or p_amount_cents > payment.amount_cents
    or nullif(p_refund_id, '') is null
    or p_refund_status is null or p_refund_status not in ('pending', 'succeeded', 'failed')
  then raise exception 'Refund does not match checkout'; end if;

  full_charge := p_amount_cents = payment.amount_cents;
  if (full_charge and (
    payment.refund_requested_at is null
    or (payment.refund_id is not null and payment.refund_id <> p_refund_id)
  )) or (not full_charge and payment.refund_requested_at is not null
          and payment.refund_status is distinct from 'failed')
  then raise exception 'Refund conflicts with the full-charge operation'; end if;

  insert into public.stripe_order_refunds as current_refund (stripe_refund_id, order_id, amount_cents, status)
  values (p_refund_id, p_order_id, p_amount_cents, p_refund_status)
  on conflict (stripe_refund_id) do update
  set status = case
      when current_refund.status = 'failed'
        or (current_refund.status = 'succeeded' and excluded.status = 'pending')
      then current_refund.status else excluded.status end,
    updated_at = case when current_refund.status = excluded.status
        or current_refund.status = 'failed'
        or (current_refund.status = 'succeeded' and excluded.status = 'pending')
      then current_refund.updated_at else now() end
  where current_refund.order_id = excluded.order_id and current_refund.amount_cents = excluded.amount_cents
  returning status into recorded_status;

  if not found then raise exception 'Refund ID conflicts with an existing refund'; end if;
  if (select coalesce(sum(amount_cents), 0) from public.stripe_order_refunds
      where order_id = p_order_id and status in ('pending', 'succeeded')) > payment.amount_cents
  then raise exception 'Refunds exceed the original payment'; end if;

  select coalesce(sum(amount_cents), 0) = payment.amount_cents into refunded
  from public.stripe_order_refunds where order_id = p_order_id and status = 'succeeded';

  update public.stripe_order_checkout
  set payment_status = case when refunded then 'refunded' else 'paid' end,
    refund_id = case when full_charge then p_refund_id else refund_id end,
    refund_status = case when full_charge then recorded_status else refund_status end
  where order_id = p_order_id;

  update public.orders set status = case when refunded then 'refunded' else 'paid' end
  where id = p_order_id and status = case when refunded then 'paid' else 'refunded' end;
end;
$$;

-- Keep refund failures visible alongside confirmed refund amounts.
create or replace view public.order_overviews with (security_invoker = true) as
select
  o.id, o.user_id, o.email, o.order_number, o.product_name, o.created_at,
  o.total, o.status, o.environment,
  o.order_number || ' ' || o.email as search_text,
  checkout.payment_status,
  coalesce(checkout.refund_status,
    case when checkout.refund_requested_at is not null or refunds.pending then 'pending'
      when refunds.confirmed_cents > 0 then 'succeeded'
      when refunds.failed then 'failed' end
  ) as refund_status,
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
  coalesce(refunds.failed or checkout.refund_status = 'failed', false) as refund_failed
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
    bool_or(e.event = 'FORM_SUBMITTED') as intake_submitted,
    bool_or(e.event = 'CONSULT_CONCLUDED') as consultation_completed,
    bool_or(e.event = 'RX_WRITTEN') as prescription_written,
    bool_or(e.event = 'CONSULT_CONCLUDED' and e.payload ->> 'visitOutcome' = 'referred') as referred,
    bool_or(e.event = 'CONSULT_CONCLUDED' and e.payload ->> 'visitOutcome' = 'prescribed') as prescribed
  from public.beluga_visits v
  join public.beluga_webhook_events e on e.master_id = v.master_id and e.environment = v.environment
  where v.order_id = o.id and v.environment = checkout.payment_mode
) beluga on true;
