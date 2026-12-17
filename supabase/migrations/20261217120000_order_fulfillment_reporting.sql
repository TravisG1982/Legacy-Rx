-- Project only confirmed, same-mode receipts. Provider order and tracker are separate identities.
create function public.order_fulfillment(p_order_id uuid, p_mode text)
returns table (fulfillment_status text, pharmacy_orders jsonb, tracking_statuses text[])
language sql stable strict security invoker set search_path = '' as $$
  with events as (
    select e.event, e.id, e.received_at, trim(e.payload ->> 'orderId') as order_id,
      nullif(trim(e.payload #>> '{info,trackerId}'), '') as tracker_id,
      nullif(trim(e.payload #>> '{info,tracking}'), '') as tracking,
      nullif(trim(e.payload #>> '{info,carrier}'), '') as carrier
    from public.beluga_visits v
    join public.beluga_webhook_events e on e.master_id = v.master_id and e.environment = v.environment
    where v.order_id = p_order_id and v.environment = p_mode
      and not e.possible_duplicate
      and e.event in (
        'PHARMACY_ORDER_IN_FULFILLMENT', 'PHARMACY_ORDER_SHIPPED', 'PHARMACY_ORDER_DELIVERED',
        'PACKAGE_IN_TRANSIT', 'PACKAGE_OUT_FOR_DELIVERY', 'PACKAGE_DELIVERED', 'PACKAGE_DELIVERY_FAILED'
      )
  ), pharmacy as (
    select order_id, max(case event
      when 'PHARMACY_ORDER_IN_FULFILLMENT' then 1
      when 'PHARMACY_ORDER_SHIPPED' then 2
      when 'PHARMACY_ORDER_DELIVERED' then 3
    end) as stage,
      (array_agg(carrier order by received_at desc, id desc)
        filter (where event = 'PHARMACY_ORDER_SHIPPED' and carrier is not null))[1] as carrier
    from events
    group by order_id
  ), packages as (
    select * from events where event like 'PACKAGE_%'
  ), tracking_alias as (
    select order_id, tracking, case when count(distinct tracker_id) = 1 then min(tracker_id) end as tracker_id
    from packages where tracking is not null and tracker_id is not null
    group by order_id, tracking
  ), packages_with_identity as (
    select p.*, coalesce(p.tracker_id, a.tracker_id) as display_tracker,
      coalesce('id:' || coalesce(p.tracker_id, a.tracker_id),
        case when a.order_id is null then 'tracking:' || p.tracking end) as package_key
    from packages p
    left join tracking_alias a on a.order_id = p.order_id and a.tracking = p.tracking
  ), package_counts as (
    select order_id, count(distinct package_key) as known_count
    from packages_with_identity group by order_id
  ), package_progress as (
    select p.order_id, coalesce(p.package_key, '') as package_key,
      max(p.display_tracker) as tracker_id,
      (array_agg(p.carrier order by p.received_at desc, p.id desc)
        filter (where p.carrier is not null))[1] as carrier,
      case
        when bool_or(p.event = 'PACKAGE_DELIVERED') then 'delivered'
        when (array_agg(p.event order by p.received_at desc,
          (p.event = 'PACKAGE_DELIVERY_FAILED') desc, p.id desc))[1] = 'PACKAGE_DELIVERY_FAILED'
          then 'delivery_failed'
        when bool_or(p.event = 'PACKAGE_OUT_FOR_DELIVERY') then 'out_for_delivery'
        else 'in_transit'
      end as status
    from packages_with_identity p join package_counts n using (order_id)
    -- An unidentified event cannot update an identified package.
    where p.package_key is not null or n.known_count = 0
    group by p.order_id, coalesce(p.package_key, '')
  ), pharmacy_progress as (
    select f.order_id, f.carrier, p.packages,
      case
        when p.failed then 'delivery_failed'
        when p.all_delivered or (p.packages is null and f.stage = 3) then 'delivered'
        when p.packages is not null or f.stage >= 2 then 'shipped'
        else 'order_processing'
      end as status
    from pharmacy f
    left join lateral (
      select jsonb_agg(jsonb_build_object('trackerId', tracker_id, 'carrier', carrier, 'status', status)
        order by package_key collate "C") as packages,
        bool_and(status = 'delivered') as all_delivered,
        bool_or(status = 'delivery_failed') as failed
      from package_progress where order_id = f.order_id
    ) p on true
  )
  select
    case
      when bool_or(status = 'delivery_failed') then 'delivery_failed'
      when bool_and(status = 'delivered') then 'delivered'
      when bool_or(status in ('shipped', 'delivered')) then 'shipped'
      when count(*) > 0 then 'order_processing'
    end,
    coalesce(jsonb_agg(jsonb_build_object('orderId', order_id, 'status', status, 'carrier', carrier,
      'packages', coalesce(packages, '[]'::jsonb)) order by order_id collate "C"), '[]'::jsonb),
    array(select distinct status from package_progress order by status)
  from pharmacy_progress;
$$;

revoke all on function public.order_fulfillment(uuid, text) from public, anon, authenticated;
grant execute on function public.order_fulfillment(uuid, text) to service_role;

create view public.order_fulfillment_overviews with (security_invoker = true) as
select o.*,
  coalesce(f.fulfillment_status,
    case when o.status in ('order_processing', 'shipped', 'delivered') then o.status end) as fulfillment_status,
  coalesce(f.pharmacy_orders, '[]'::jsonb) as pharmacy_orders,
  coalesce(f.tracking_statuses, '{}'::text[]) as tracking_statuses
from public.order_overviews o
left join lateral public.order_fulfillment(o.id, case
  when o.payment_status is not null and o.environment = 'stripe_live' then 'live'
  when o.payment_status is not null and o.environment = 'stripe_test' then 'test'
end) f on true;

revoke all on public.order_fulfillment_overviews from public, anon, authenticated, service_role;
grant select on public.order_fulfillment_overviews to service_role;

create or replace function public.admin_order_summary(p_from date, p_through date)
returns jsonb
language sql stable security invoker set search_path = '' as $$
  with period as (
    select p_from::timestamp at time zone 'America/New_York' as starts,
      (p_through + 1)::timestamp at time zone 'America/New_York' as ends
  ), orders as (
    select o.* from public.order_fulfillment_overviews o, period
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
    'stripeUnpaid', count(*) filter (where payment_status in ('pending', 'expired')),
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
    'awaitingFulfillment', count(*) filter (
      where fulfillment_status is null
        and not cancellation_requested and not full_refund_requested
        and refund_status is distinct from 'pending'
        and case when environment = 'stripe_live' then
          payment_status = 'paid' and status in ('paid', 'prescribed')
          and (visit_outcome = 'prescribed' or (visit_outcome is null and prescription_written))
        else status = 'prescribed' end
    ),
    'inFulfillment', count(*) filter (where fulfillment_status = 'order_processing'),
    'shipped', count(*) filter (where fulfillment_status = 'shipped'),
    'delivered', count(*) filter (where fulfillment_status = 'delivered'),
    'deliveryFailed', count(*) filter (where fulfillment_status = 'delivery_failed'),
    'grossCents', (select gross from sales),
    'netCents', (select gross from sales) - (select total from refunds),
    'refundedCents', (select total from refunds),
    'refunds', (select count from refunds)
  ) from orders;
$$;

create or replace function public.export_admin_orders(p_from date, p_through date, p_status text)
returns jsonb
language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(rows order by rows.order_date desc, rows.order_number desc), '[]'::jsonb)
  from (
    select o.order_number, o.created_at as order_date, o.product_name, o.total, o.status,
      o.payment_status, o.consultation_completed, o.visit_outcome,
      o.fulfillment_status, o.tracking_statuses,
      o.refunded_amount_cents, o.refund_status, o.refund_failed
    from public.order_fulfillment_overviews o
    where o.environment <> 'stripe_test'
      and o.created_at >= (p_from::timestamp at time zone 'America/New_York')
      and o.created_at < ((p_through + 1)::timestamp at time zone 'America/New_York')
      and (p_status = 'all' or case
        when p_status in ('order_processing', 'shipped', 'delivered', 'delivery_failed')
        then o.fulfillment_status = p_status
        else o.status = p_status end)
    order by o.created_at desc, o.order_number desc
    limit 5001
  ) rows;
$$;

-- Use only opaque references for financial reconciliation.
create function public.export_stripe_order_references(p_from date, p_through date)
returns jsonb
language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(rows order by rows.order_number), '[]'::jsonb)
  from (
    select o.order_number, o.stripe_payment_intent_id as payment_intent_id
    from public.orders o
    join public.stripe_order_checkout q on q.order_id = o.id and q.payment_mode = 'live'
    where o.environment = 'stripe_live' and o.stripe_payment_intent_id is not null
      and o.created_at >= (p_from::timestamp at time zone 'America/New_York')
      and o.created_at < ((p_through + 1)::timestamp at time zone 'America/New_York')
    order by o.order_number
    limit 5001
  ) rows;
$$;
revoke all on function public.export_stripe_order_references(date,date) from public, anon, authenticated;
grant execute on function public.export_stripe_order_references(date,date) to service_role;
