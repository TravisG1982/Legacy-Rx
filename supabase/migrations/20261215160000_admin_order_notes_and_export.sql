alter table public.admin_roles
  add column manage_order_notes boolean not null default false,
  add column export_orders boolean not null default false,
  add constraint admin_order_actions_require_view
    check (view_orders or (not manage_order_notes and not export_orders));

drop function public.list_admin_staff(uuid);
create function public.list_admin_staff(p_actor_id uuid)
returns table (
  user_id uuid, email text, updated_at timestamptz, view_orders boolean,
  manage_order_notes boolean, export_orders boolean, view_leads boolean,
  delete_leads boolean, view_pricing boolean
)
language sql stable security definer set search_path = '' as $$
  select r.user_id, u.email::text, r.updated_at, r.view_orders, r.manage_order_notes,
    r.export_orders, r.view_leads, r.delete_leads, r.view_pricing
  from public.admin_roles r join auth.users u on u.id = r.user_id
  where r.role = 'staff' and exists (
    select 1 from public.admin_roles actor join auth.users a on a.id = actor.user_id
    where actor.user_id = p_actor_id and actor.role = 'owner' and a.email_confirmed_at is not null
  )
  order by u.email, r.user_id;
$$;

drop function public.change_admin_staff_access(uuid, text, uuid, text, timestamptz, boolean, boolean, boolean, boolean);
create function public.change_admin_staff_access(
  p_actor_id uuid, p_action text, p_staff_id uuid, p_email text, p_version timestamptz,
  p_view_orders boolean, p_manage_order_notes boolean, p_export_orders boolean,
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
      p_view_orders is null or p_manage_order_notes is null or p_export_orders is null
      or p_view_leads is null or p_delete_leads is null or p_view_pricing is null
      or (p_delete_leads and not p_view_leads)
      or ((p_manage_order_notes or p_export_orders) and not p_view_orders)
    )
  ) then raise exception 'invalid staff access request' using errcode = '22023'; end if;

  if p_action = 'grant' then
    select id into strict target_id from auth.users
    where lower(email) = lower(trim(p_email)) and email_confirmed_at is not null;
    insert into public.admin_roles (
      user_id, role, view_orders, manage_order_notes, export_orders, view_leads, delete_leads, view_pricing
    ) values (
      target_id, 'staff', p_view_orders, p_manage_order_notes, p_export_orders,
      p_view_leads, p_delete_leads, p_view_pricing
    );
  elsif p_action = 'update' then
    update public.admin_roles set view_orders = p_view_orders,
      manage_order_notes = p_manage_order_notes, export_orders = p_export_orders,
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

create table public.admin_order_notes (
  id uuid primary key,
  order_id uuid not null references public.orders(id),
  author_id uuid not null,
  author_email text not null,
  author_name text,
  body text not null check (char_length(trim(body)) between 1 and 2000),
  created_at timestamptz not null default now()
);

create index admin_order_notes_order_idx on public.admin_order_notes (order_id, created_at desc, id desc);
alter table public.admin_order_notes enable row level security;
revoke all on public.admin_order_notes from public, anon, authenticated, service_role;
grant select on public.admin_order_notes to service_role;

create function public.add_admin_order_note(p_actor_id uuid, p_order_id uuid, p_note_id uuid, p_body text)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  actor_email text;
  actor_name text;
begin
  select a.email, nullif(left(trim(coalesce(a.raw_user_meta_data ->> 'full_name',
    a.raw_user_meta_data ->> 'name')), 120), '')
  into actor_email, actor_name
  from public.admin_roles r join auth.users a on a.id = r.user_id
  where r.user_id = p_actor_id and a.email_confirmed_at is not null and a.email is not null
    and (r.role = 'owner' or (r.view_orders and r.manage_order_notes))
  for share of r;
  if not found then raise exception 'order notes access required' using errcode = '42501'; end if;

  insert into public.admin_order_notes (id, order_id, author_id, author_email, author_name, body)
  select p_note_id, o.id, p_actor_id, actor_email, actor_name, trim(p_body)
  from public.orders o where o.id = p_order_id and o.environment <> 'stripe_test'
  on conflict (id) do nothing;
  if found then
    insert into public.admin_audit_log (actor_id, action, object_type, object_id, result)
    values (p_actor_id, 'add_order_note', 'order', p_order_id::text, 'success');
  elsif not exists (
    select 1 from public.admin_order_notes
    where id = p_note_id and order_id = p_order_id and author_id = p_actor_id and body = trim(p_body)
  ) then
    raise exception 'Order note is unavailable';
  end if;
end;
$$;

-- The projection is an allowlist. It never returns contact information, notes,
-- clinical answers or raw provider data.
create function public.export_admin_orders(p_from date, p_through date, p_status text)
returns jsonb
language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(rows order by rows.order_date desc, rows.order_number desc), '[]'::jsonb)
  from (
    select o.order_number, o.created_at as order_date, o.product_name, o.total, o.status,
      o.payment_status, o.consultation_completed, o.visit_outcome,
      case when o.status in ('order_processing', 'shipped', 'delivered') then o.status end
        as fulfillment_status,
      o.refunded_amount_cents, o.refund_status, o.refund_failed
    from public.order_overviews o
    where o.environment <> 'stripe_test'
      and o.created_at >= (p_from::timestamp at time zone 'America/New_York')
      and o.created_at < ((p_through + 1)::timestamp at time zone 'America/New_York')
      and (p_status = 'all' or o.status = p_status)
    order by o.created_at desc, o.order_number desc
    limit 5001
  ) rows;
$$;

revoke all on function public.list_admin_staff(uuid),
  public.change_admin_staff_access(uuid, text, uuid, text, timestamptz, boolean, boolean, boolean, boolean, boolean, boolean),
  public.add_admin_order_note(uuid, uuid, uuid, text),
  public.export_admin_orders(date, date, text)
from public, anon, authenticated, service_role;

grant execute on function public.list_admin_staff(uuid),
  public.change_admin_staff_access(uuid, text, uuid, text, timestamptz, boolean, boolean, boolean, boolean, boolean, boolean),
  public.add_admin_order_note(uuid, uuid, uuid, text),
  public.export_admin_orders(date, date, text)
to service_role;
