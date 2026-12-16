alter table public.admin_roles
  add column manage_order_refunds boolean not null default false,
  add constraint admin_refunds_require_view check (view_orders or not manage_order_refunds);

drop function public.list_admin_staff(uuid);
create function public.list_admin_staff(p_actor_id uuid)
returns table (
  user_id uuid, email text, updated_at timestamptz, view_orders boolean,
  manage_order_notes boolean, export_orders boolean, manage_order_refunds boolean, view_leads boolean,
  delete_leads boolean, view_pricing boolean
)
language sql stable security definer set search_path = '' as $$
  select r.user_id, u.email::text, r.updated_at, r.view_orders, r.manage_order_notes,
    r.export_orders, r.manage_order_refunds, r.view_leads, r.delete_leads, r.view_pricing
  from public.admin_roles r join auth.users u on u.id = r.user_id
  where r.role = 'staff' and exists (
    select 1 from public.admin_roles actor join auth.users a on a.id = actor.user_id
    where actor.user_id = p_actor_id and actor.role = 'owner' and a.email_confirmed_at is not null
  )
  order by u.email, r.user_id;
$$;

drop function public.change_admin_staff_access(uuid, text, uuid, text, timestamptz, boolean, boolean, boolean, boolean, boolean, boolean);
create function public.change_admin_staff_access(
  p_actor_id uuid, p_action text, p_staff_id uuid, p_email text, p_version timestamptz,
  p_view_orders boolean, p_manage_order_notes boolean, p_export_orders boolean, p_manage_order_refunds boolean,
  p_view_leads boolean, p_delete_leads boolean, p_view_pricing boolean
)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  target_id uuid;
begin
  perform 1 from public.admin_roles r join auth.users u on u.id = r.user_id
  where r.user_id = p_actor_id and r.role = 'owner' and u.email_confirmed_at is not null
  for share of r;
  if not found then raise exception 'owner access required' using errcode = '42501'; end if;

  if p_action is null or p_action not in ('grant', 'update', 'revoke') or (
    p_action <> 'revoke' and (
      p_view_orders is null or p_manage_order_notes is null or p_export_orders is null or p_manage_order_refunds is null
      or p_view_leads is null or p_delete_leads is null or p_view_pricing is null
      or (p_delete_leads and not p_view_leads)
      or ((p_manage_order_notes or p_export_orders or p_manage_order_refunds) and not p_view_orders)
    )
  ) then raise exception 'invalid staff access request' using errcode = '22023'; end if;

  if p_action = 'grant' then
    select id into strict target_id from auth.users
    where lower(email) = lower(trim(p_email)) and email_confirmed_at is not null;
    insert into public.admin_roles (
      user_id, role, view_orders, manage_order_notes, export_orders, manage_order_refunds, view_leads, delete_leads, view_pricing
    ) values (
      target_id, 'staff', p_view_orders, p_manage_order_notes, p_export_orders, p_manage_order_refunds,
      p_view_leads, p_delete_leads, p_view_pricing
    );
  elsif p_action = 'update' then
    update public.admin_roles set view_orders = p_view_orders,
      manage_order_notes = p_manage_order_notes, export_orders = p_export_orders, manage_order_refunds = p_manage_order_refunds,
      view_leads = p_view_leads, delete_leads = p_delete_leads, view_pricing = p_view_pricing
    where user_id = p_staff_id and role = 'staff' and updated_at = p_version
    returning user_id into target_id;
  else
    delete from public.admin_roles
    where user_id = p_staff_id and role = 'staff' and updated_at = p_version
    returning user_id into target_id;
  end if;

  if target_id is null then raise exception 'staff access changed' using errcode = 'P0002'; end if;
  insert into public.admin_audit_log(actor_id, action, object_type, object_id, result)
  values (p_actor_id, p_action || '_staff_access', 'staff_access', target_id::text, 'success');
  return target_id;
end;
$$;

revoke all on function public.list_admin_staff(uuid),
  public.change_admin_staff_access(uuid,text,uuid,text,timestamptz,boolean,boolean,boolean,boolean,boolean,boolean,boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.list_admin_staff(uuid),
  public.change_admin_staff_access(uuid,text,uuid,text,timestamptz,boolean,boolean,boolean,boolean,boolean,boolean,boolean)
  to service_role;

create table public.stripe_admin_refund_requests (
  id uuid primary key,
  order_id uuid not null references public.stripe_order_checkout(order_id),
  actor_id uuid not null,
  amount_cents integer not null check (amount_cents > 0),
  created_at timestamptz not null default now(),
  stripe_refund_id text unique references public.stripe_order_refunds(stripe_refund_id) deferrable initially deferred,
  closed_at timestamptz,
  check (closed_at is null or stripe_refund_id is null)
);

create index stripe_admin_refund_requests_order_idx on public.stripe_admin_refund_requests(order_id);
alter table public.stripe_admin_refund_requests enable row level security;
revoke all on public.stripe_admin_refund_requests from public, anon, authenticated, service_role;
grant select on public.stripe_admin_refund_requests to service_role;

create function public.admin_sandbox_refund_payment(p_order_id uuid, p_account_id text)
returns jsonb
language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    'paymentIntent', o.stripe_payment_intent_id,
    'availableCents', case when q.payment_status <> 'paid' or (
      q.refund_requested_at is not null and q.refund_status is distinct from 'failed'
    ) then 0 else q.amount_cents - refunds.total end,
    'active', (
      select jsonb_build_object('id', a.id, 'amountCents', a.amount_cents,
        'canClose', a.stripe_refund_id is null and a.created_at <= now() - interval '24 hours')
      from public.stripe_admin_refund_requests a
      left join public.stripe_order_refunds r on r.stripe_refund_id = a.stripe_refund_id
      where a.order_id = q.order_id and a.closed_at is null
        and (r.status is null or r.status = 'pending')
      order by a.created_at, a.id limit 1
    )
  )
  from public.stripe_order_checkout q
  join public.orders o on o.id = q.order_id
  cross join lateral (
    select coalesce(sum(r.amount_cents), 0) as total from public.stripe_order_refunds r
    where r.order_id = q.order_id and r.status in ('pending', 'succeeded')
  ) refunds
  where q.order_id = p_order_id and q.stripe_account_id = p_account_id
    and q.payment_mode = 'test' and o.environment = 'stripe_test';
$$;

create function public.claim_admin_sandbox_refund(
  p_actor_id uuid, p_order_id uuid, p_account_id text, p_request_id uuid,
  p_amount_cents integer, p_expected_available_cents integer
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  intent_id text;
  existing public.stripe_admin_refund_requests%rowtype;
  payment jsonb;
begin
  perform 1 from public.admin_roles r join auth.users u on u.id = r.user_id
  where r.user_id = p_actor_id and u.email_confirmed_at is not null
    and (r.role = 'owner' or (r.view_orders and r.manage_order_refunds))
  for share of r;
  if not found then raise exception 'Refund permission required' using errcode = '42501'; end if;

  select o.stripe_payment_intent_id into intent_id
  from public.stripe_order_checkout q join public.orders o on o.id = q.order_id
  where q.order_id = p_order_id and q.stripe_account_id = p_account_id
    and q.payment_mode = 'test' and o.environment = 'stripe_test'
    and q.payment_status in ('paid', 'refunded') and o.stripe_payment_intent_id is not null
  for update of q;
  if not found then raise exception 'Stripe Sandbox payment unavailable' using errcode = 'P0002'; end if;

  select * into existing from public.stripe_admin_refund_requests where id = p_request_id;
  if found then
    if existing.order_id <> p_order_id or existing.amount_cents is distinct from p_amount_cents then
      raise exception 'Refund request does not match' using errcode = '22023';
    end if;
    if existing.closed_at is not null then
      raise exception 'Refund request is closed' using errcode = '22023';
    end if;
  else
    payment := public.admin_sandbox_refund_payment(p_order_id, p_account_id);
    if p_amount_cents is null or p_amount_cents <= 0
      or p_expected_available_cents is distinct from (payment ->> 'availableCents')::integer
      or p_amount_cents > p_expected_available_cents
      or payment -> 'active' is distinct from 'null'::jsonb
    then raise exception 'Refund amount or balance changed' using errcode = '22023'; end if;

    insert into public.stripe_admin_refund_requests (id, order_id, actor_id, amount_cents)
    values (p_request_id, p_order_id, p_actor_id, p_amount_cents)
    returning * into existing;

    insert into public.admin_audit_log(actor_id, action, object_type, object_id, result)
    values (p_actor_id, 'request_sandbox_refund', 'order', p_order_id::text, 'success');
  end if;

  return jsonb_build_object('createdAt', existing.created_at, 'paymentIntent', intent_id,
    'refundId', existing.stripe_refund_id);
end;
$$;

-- The server calls this only after staff review and a Stripe lookup. Once the
-- original write window has elapsed, the request can be closed without a new Stripe write.
create function public.close_admin_sandbox_refund(
  p_actor_id uuid, p_order_id uuid, p_account_id text, p_request_id uuid
) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.admin_roles r join auth.users u on u.id = r.user_id
  where r.user_id = p_actor_id and u.email_confirmed_at is not null
    and (r.role = 'owner' or (r.view_orders and r.manage_order_refunds))
  for share of r;
  if not found then raise exception 'Refund permission required' using errcode = '42501'; end if;

  perform 1 from public.stripe_order_checkout q join public.orders o on o.id = q.order_id
  where q.order_id = p_order_id and q.stripe_account_id = p_account_id
    and q.payment_mode = 'test' and o.environment = 'stripe_test'
  for update of q;
  if not found then raise exception 'Stripe Sandbox payment unavailable' using errcode = 'P0002'; end if;

  update public.stripe_admin_refund_requests set closed_at = now()
  where id = p_request_id and order_id = p_order_id and stripe_refund_id is null
    and closed_at is null and created_at <= now() - interval '24 hours';
  if found then
    insert into public.admin_audit_log(actor_id, action, object_type, object_id, result)
    values (p_actor_id, 'close_sandbox_refund_request', 'order', p_order_id::text, 'success');
  elsif not exists (select 1 from public.stripe_admin_refund_requests
      where id = p_request_id and order_id = p_order_id and closed_at is not null) then
    raise exception 'Refund request is not eligible to close' using errcode = '22023';
  end if;
end;
$$;

create function public.save_admin_sandbox_refund(
  p_request_id uuid, p_order_id uuid, p_account_id text, p_payment_intent_id text,
  p_amount_cents integer, p_currency text, p_refund_id text, p_refund_status text
) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.stripe_order_checkout q join public.orders o on o.id = q.order_id
  where q.order_id = p_order_id and q.stripe_account_id = p_account_id
    and q.payment_mode = 'test' and o.environment = 'stripe_test'
  for update of q;
  if not found then raise exception 'Stripe Sandbox payment unavailable'; end if;

  update public.stripe_admin_refund_requests
  set stripe_refund_id = p_refund_id, closed_at = null
  where id = p_request_id and order_id = p_order_id and amount_cents = p_amount_cents
    and (stripe_refund_id is null or stripe_refund_id = p_refund_id);
  if not found then raise exception 'Sandbox refund does not match the request'; end if;

  perform public.save_stripe_order_refund(p_order_id, p_account_id, 'test', p_payment_intent_id,
    p_amount_cents, p_currency, p_refund_id, p_refund_status);
end;
$$;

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
    bool_or(e.event = 'FORM_SUBMITTED') as intake_submitted,
    bool_or(e.event = 'CONSULT_CONCLUDED') as consultation_completed,
    bool_or(e.event = 'RX_WRITTEN') as prescription_written,
    bool_or(e.event = 'CONSULT_CANCELED') as cancellation_requested,
    bool_or(e.event = 'CONSULT_CONCLUDED' and e.payload ->> 'visitOutcome' = 'referred') as referred,
    bool_or(e.event = 'CONSULT_CONCLUDED' and e.payload ->> 'visitOutcome' = 'prescribed') as prescribed
  from public.beluga_visits v
  join public.beluga_webhook_events e on e.master_id = v.master_id and e.environment = v.environment
  where v.order_id = o.id and v.environment = checkout.payment_mode
) beluga on true;

create function public.admin_order_summary(p_from date, p_through date)
returns jsonb
language sql stable security invoker set search_path = '' as $$
  with period as (
    select p_from::timestamp at time zone 'America/New_York' as starts,
      (p_through + 1)::timestamp at time zone 'America/New_York' as ends
  ), orders as (
    select o.* from public.order_overviews o, period
    where o.environment <> 'stripe_test' and o.created_at >= period.starts and o.created_at < period.ends
  ), payment_receipts as (
    select e.order_id, e.stripe_account_id, min(e.received_at) as confirmed_at
    from public.stripe_order_checkout_events e
    where e.event_type = 'checkout.session.completed'
    group by e.order_id, e.stripe_account_id
  ), sales as (
    select coalesce(sum(q.amount_cents), 0) as gross
    from public.stripe_order_checkout q
    join public.orders o on o.id = q.order_id and o.environment = 'stripe_live'
    join payment_receipts receipt on receipt.order_id = q.order_id
      and receipt.stripe_account_id = q.stripe_account_id
    cross join period
    where q.payment_mode = 'live' and q.payment_status in ('paid', 'refunded')
      and receipt.confirmed_at >= period.starts and receipt.confirmed_at < period.ends
  ), refunds as (
    select count(*) as count, coalesce(sum(r.amount_cents), 0) as total
    from public.stripe_order_refunds r
    join public.stripe_order_checkout q on q.order_id = r.order_id and q.payment_mode = 'live'
    join public.orders o on o.id = q.order_id and o.environment = 'stripe_live'
    cross join period
    where r.status = 'succeeded' and r.updated_at >= period.starts and r.updated_at < period.ends
  )
  select jsonb_build_object(
    'orders', count(*),
    'stripePaid', count(*) filter (where payment_status in ('paid', 'refunded')),
    'stripeAwaitingPayment', count(*) filter (where payment_status = 'pending'),
    'intakeUnconfirmed', count(*) filter (where payment_status = 'paid' and status = 'paid'
      and not intake_submitted and not consultation_completed and not prescription_written
      and not cancellation_requested and refund_status is distinct from 'pending'),
    'intakesAwaitingOutcome', count(*) filter (where intake_submitted and not consultation_completed
      and not prescription_written and not cancellation_requested
      and status not in ('cancelled', 'refunded')),
    'approved', count(*) filter (where visit_outcome = 'prescribed'),
    'referred', count(*) filter (where visit_outcome = 'referred'),
    'canceled', count(*) filter (where status = 'cancelled'),
    'grossCents', (select gross from sales),
    'netCents', (select gross from sales) - (select total from refunds),
    'refundedCents', (select total from refunds),
    'refunds', (select count from refunds)
  ) from orders;
$$;

revoke all on function public.admin_sandbox_refund_payment(uuid,text),
  public.claim_admin_sandbox_refund(uuid,uuid,text,uuid,integer,integer),
  public.close_admin_sandbox_refund(uuid,uuid,text,uuid),
  public.save_admin_sandbox_refund(uuid,uuid,text,text,integer,text,text,text),
  public.admin_order_summary(date,date) from public, anon, authenticated, service_role;
grant execute on function public.admin_sandbox_refund_payment(uuid,text),
  public.claim_admin_sandbox_refund(uuid,uuid,text,uuid,integer,integer),
  public.close_admin_sandbox_refund(uuid,uuid,text,uuid),
  public.save_admin_sandbox_refund(uuid,uuid,text,text,integer,text,text,text),
  public.admin_order_summary(date,date) to service_role;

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
  legacy_full_request boolean;
  manual_refund boolean;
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

  select exists (select 1 from public.stripe_admin_refund_requests a
    where a.order_id = p_order_id and a.stripe_refund_id = p_refund_id) into manual_refund;
  legacy_full_request := not manual_refund and p_amount_cents = payment.amount_cents;
  if (legacy_full_request and (
    payment.refund_requested_at is null
    or (payment.refund_id is not null and payment.refund_id <> p_refund_id)
  )) or (not manual_refund and not legacy_full_request and payment.refund_requested_at is not null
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
    refund_id = case when legacy_full_request then p_refund_id else refund_id end,
    refund_status = case when legacy_full_request then recorded_status else refund_status end
  where order_id = p_order_id;

  update public.orders set status = case when refunded then 'refunded' else 'paid' end
  where id = p_order_id and status = case when refunded then 'paid' else 'refunded' end;
end;
$$;
