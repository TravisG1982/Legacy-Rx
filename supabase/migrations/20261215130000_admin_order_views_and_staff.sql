alter table public.admin_roles add column view_orders boolean not null default false;

create index beluga_visits_order_environment_idx
  on public.beluga_visits (order_id, environment) where order_id is not null;

-- Service-only projection. Clinical receipts contribute milestones, never raw payloads
-- or a presumed delivery sequence.
create view public.order_overviews with (security_invoker = true) as
select
  o.id, o.user_id, o.email, o.order_number, o.product_name, o.created_at,
  o.total, o.status, o.environment,
  o.order_number || ' ' || o.email as search_text,
  checkout.payment_status,
  coalesce(checkout.refund_status,
    case when checkout.refund_requested_at is not null then 'pending' end
  ) as refund_status,
  coalesce(beluga.intake_submitted, false) as intake_submitted,
  coalesce(beluga.consultation_completed, false) as consultation_completed,
  coalesce(beluga.prescription_written, false) as prescription_written,
  case
    when beluga.referred and (beluga.prescribed or beluga.prescription_written) then 'review'
    when beluga.referred then 'referred'
    when beluga.prescribed then 'prescribed'
  end as visit_outcome
from public.orders o
left join public.stripe_order_checkout checkout
  on checkout.order_id = o.id and o.environment = 'stripe_' || checkout.payment_mode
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

revoke all on public.order_overviews from public, anon, authenticated, service_role;
grant select on public.order_overviews to service_role;

create function public.list_admin_staff(p_actor_id uuid)
returns table (
  user_id uuid, email text, updated_at timestamptz, view_orders boolean,
  view_leads boolean, delete_leads boolean, view_pricing boolean
)
language sql stable security definer set search_path = ''
as $$
  select r.user_id, u.email::text, r.updated_at, r.view_orders, r.view_leads, r.delete_leads, r.view_pricing
  from public.admin_roles r join auth.users u on u.id = r.user_id
  where r.role = 'staff' and exists (
    select 1 from public.admin_roles actor join auth.users a on a.id = actor.user_id
    where actor.user_id = p_actor_id and actor.role = 'owner' and a.email_confirmed_at is not null
  )
  order by u.email, r.user_id;
$$;

-- The server authenticates the actor with MFA. This transaction rechecks current
-- ownership, writes only staff assignments, and commits access and audit together.
create function public.change_admin_staff_access(
  p_actor_id uuid, p_action text, p_staff_id uuid, p_email text, p_version timestamptz,
  p_view_orders boolean, p_view_leads boolean, p_delete_leads boolean, p_view_pricing boolean
)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  target_id uuid;
begin
  perform 1 from public.admin_roles r join auth.users u on u.id = r.user_id
  where r.user_id = p_actor_id and r.role = 'owner' and u.email_confirmed_at is not null
  for share of r;
  if not found then
    raise exception 'owner access required' using errcode = '42501';
  end if;

  if p_action is null or p_action not in ('grant', 'update', 'revoke') or (
    p_action <> 'revoke' and (
      p_view_orders is null or p_view_leads is null or p_delete_leads is null or p_view_pricing is null
      or (p_delete_leads and not p_view_leads)
    )
  ) then
    raise exception 'invalid staff access request' using errcode = '22023';
  end if;

  if p_action = 'grant' then
    select id into strict target_id from auth.users
    where lower(email) = lower(trim(p_email)) and email_confirmed_at is not null;
    insert into public.admin_roles(user_id, role, view_orders, view_leads, delete_leads, view_pricing)
    values (target_id, 'staff', p_view_orders, p_view_leads, p_delete_leads, p_view_pricing);
  elsif p_action = 'update' then
    update public.admin_roles
    set view_orders = p_view_orders, view_leads = p_view_leads,
        delete_leads = p_delete_leads, view_pricing = p_view_pricing
    where user_id = p_staff_id and role = 'staff' and updated_at = p_version
    returning user_id into target_id;
  else
    delete from public.admin_roles
    where user_id = p_staff_id and role = 'staff' and updated_at = p_version
    returning user_id into target_id;
  end if;

  if target_id is null then
    raise exception 'staff access changed' using errcode = 'P0002';
  end if;
  insert into public.admin_audit_log(actor_id, action, object_type, object_id, result)
  values (p_actor_id, p_action || '_staff_access', 'staff_access', target_id::text, 'success');
  return target_id;
end;
$$;

revoke all on function public.list_admin_staff(uuid) from public, anon, authenticated, service_role;
grant execute on function public.list_admin_staff(uuid) to service_role;
revoke all on function public.change_admin_staff_access(uuid, text, uuid, text, timestamptz, boolean, boolean, boolean, boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.change_admin_staff_access(uuid, text, uuid, text, timestamptz, boolean, boolean, boolean, boolean)
  to service_role;
