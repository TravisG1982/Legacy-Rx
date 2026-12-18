-- #16 activates a single Stripe account separately. A migration, a key change
-- or a mode change alone must never enable real payment actions.
create table public.live_refund_activation (
  singleton boolean primary key default true check (singleton),
  stripe_account_id text not null check (stripe_account_id ~ '^acct_[A-Za-z0-9]+$'),
  enabled boolean not null default false
);
alter table public.live_refund_activation enable row level security;
revoke all on public.live_refund_activation from public, anon, authenticated, service_role;

create function public.refund_actions_enabled(p_mode text, p_account_id text)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(p_mode = 'test' or (p_mode = 'live' and exists (
    select 1 from public.live_refund_activation
    where stripe_account_id = p_account_id and enabled
  )), false);
$$;

-- A previously granted Sandbox permission must not confer access to real funds.
create function public.require_refund_operator(p_actor_id uuid, p_mode text, p_account_id text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.admin_roles r join auth.users u on u.id = r.user_id
  where r.user_id = p_actor_id and u.email_confirmed_at is not null
    and (r.role = 'owner' or (p_mode = 'test' and r.view_orders and r.manage_order_refunds))
    and public.refund_actions_enabled(p_mode,p_account_id)
  for share of r;
  if not found then raise exception 'Refund permission required' using errcode = '42501'; end if;
end;
$$;
revoke all on function public.require_refund_operator(uuid,text,text), public.refund_actions_enabled(text,text)
  from public, anon, authenticated, service_role;
grant execute on function public.refund_actions_enabled(text,text) to service_role;
