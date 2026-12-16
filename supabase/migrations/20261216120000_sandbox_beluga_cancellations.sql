create table public.sandbox_beluga_cancellations (
  order_id uuid primary key references public.stripe_order_checkout(order_id),
  master_id text not null unique references public.beluga_visits(master_id),
  outcome text not null default 'uncertain' check (outcome in ('uncertain', 'canceled', 'resolved')),
  requested_at timestamptz not null default now()
);

alter table public.sandbox_beluga_cancellations enable row level security;
revoke all on public.sandbox_beluga_cancellations from public, anon, authenticated, service_role;
grant select on public.sandbox_beluga_cancellations to service_role;

create or replace function public.admin_sandbox_refund_payment(p_order_id uuid, p_account_id text)
returns jsonb
language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    'paymentIntent', o.stripe_payment_intent_id,
    'availableCents', balance.available_cents,
    'active', active.details,
    'canResumeCancellationRefund', coalesce(c.outcome = 'canceled'
      and q.payment_status = 'paid' and q.refund_status is distinct from 'failed', false),
    'cancellation', coalesce(c.outcome, case
      when o.status = 'paid' and o.stripe_payment_intent_id is not null
        and balance.available_cents = q.amount_cents and active.details is null
        and q.refund_requested_at is null and v.master_id is not null
        and not exists (
          select 1 from public.beluga_webhook_events e
          where e.master_id = v.master_id and e.environment = 'test'
            and e.event in ('CONSULT_CONCLUDED', 'RX_WRITTEN')
        ) then 'ready'
      else 'unavailable'
    end)
  )
  from public.stripe_order_checkout q
  join public.orders o on o.id = q.order_id and o.environment = 'stripe_test'
  left join public.sandbox_beluga_cancellations c on c.order_id = q.order_id
  left join lateral (
    select min(v.master_id) as master_id from public.beluga_visits v
    where v.order_id = q.order_id and v.environment = 'test'
    having count(*) = 1 and bool_and(v.creation_status = 'created')
  ) v on true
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
      and (q.refund_requested_at is not null or c.outcome in ('uncertain', 'canceled'))
    ) then 0 else q.amount_cents - (
      select coalesce(sum(r.amount_cents), 0) from public.stripe_order_refunds r
      where r.order_id = q.order_id and r.status in ('pending', 'succeeded')
    ) end as available_cents
  ) balance
  where q.order_id = p_order_id and q.stripe_account_id = p_account_id and q.payment_mode = 'test';
$$;

create function public.claim_sandbox_beluga_cancellation(
  p_actor_id uuid, p_order_id uuid, p_account_id text, p_can_start boolean
)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  current_state text;
  visit_id text;
begin
  perform 1 from public.admin_roles r join auth.users u on u.id = r.user_id
  where r.user_id = p_actor_id and u.email_confirmed_at is not null
    and (r.role = 'owner' or (r.view_orders and r.manage_order_refunds))
  for share of r;
  if not found then raise exception 'Sandbox cancellation permission required' using errcode = '42501'; end if;

  perform 1 from public.stripe_order_checkout q
  where q.order_id = p_order_id and q.stripe_account_id = p_account_id and q.payment_mode = 'test'
  for update;
  if not found then raise exception 'Stripe Sandbox payment unavailable'; end if;

  current_state := public.admin_sandbox_refund_payment(p_order_id, p_account_id) ->> 'cancellation';
  if current_state in ('canceled', 'resolved', 'uncertain') then
    return jsonb_build_object('state', current_state);
  end if;
  if current_state is distinct from 'ready' or p_can_start is distinct from true then
    return jsonb_build_object('state', 'unavailable');
  end if;

  select master_id into strict visit_id from public.beluga_visits
  where order_id = p_order_id and environment = 'test' and creation_status = 'created';
  insert into public.sandbox_beluga_cancellations(order_id, master_id) values (p_order_id, visit_id);
  insert into public.admin_audit_log(actor_id, action, object_type, object_id, result)
  values (p_actor_id, 'request_sandbox_beluga_cancellation', 'order', p_order_id::text, 'success');
  return jsonb_build_object('state', 'claimed', 'masterId', visit_id);
end;
$$;

create function public.save_sandbox_beluga_cancellation(p_actor_id uuid, p_order_id uuid, p_master_id text, p_outcome text)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.sandbox_beluga_cancellations set outcome = p_outcome
  where order_id = p_order_id and master_id = p_master_id and outcome = 'uncertain';
  if not found then raise exception 'Beluga cancellation claim does not match'; end if;
  insert into public.admin_audit_log(actor_id, action, object_type, object_id, result)
  values (p_actor_id, 'sandbox_beluga_cancellation_' || p_outcome, 'order', p_order_id::text,
    case when p_outcome = 'uncertain' then 'failure' else 'success' end);
end;
$$;

revoke all on function public.claim_sandbox_beluga_cancellation(uuid,uuid,text,boolean),
  public.save_sandbox_beluga_cancellation(uuid,uuid,text,text) from public, anon, authenticated, service_role;
grant execute on function public.claim_sandbox_beluga_cancellation(uuid,uuid,text,boolean),
  public.save_sandbox_beluga_cancellation(uuid,uuid,text,text) to service_role;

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
  ) or exists (
    select 1 from public.stripe_admin_refund_requests a
    left join public.stripe_order_refunds r on r.stripe_refund_id = a.stripe_refund_id
    where a.order_id = p_order_id and a.closed_at is null
      and (r.status is null or r.status = 'pending')
  ) then
    raise exception 'Only a matched confirmed payment without active partial refunds can be refunded in full';
  end if;

  -- Both the checkout QA shortcut and the cancellation action use this full refund claim.
  if p_mode = 'test' and exists (
    select 1 from public.sandbox_beluga_cancellations c
    where c.order_id = p_order_id and c.outcome <> 'canceled'
  ) then raise exception 'Confirm the Beluga cancellation before a full refund'; end if;

  update public.stripe_order_checkout
  set refund_requested_at = coalesce(refund_requested_at, now())
  where order_id = p_order_id;
end;
$$;
