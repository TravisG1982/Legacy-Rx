create table public.branded_monthly_prices (
  id text primary key,
  product text not null,
  strength text not null,
  -- The monthly price includes a USD 49 consultation.
  amount_cents integer not null check (amount_cents between 4900 and 99999999),
  version integer not null default 0
);

alter table public.branded_monthly_prices enable row level security;
revoke all on public.branded_monthly_prices from public, anon, authenticated, service_role;
grant select on public.branded_monthly_prices to service_role;

insert into public.branded_monthly_prices (id, product, strength, amount_cents) values
  ('wegovy-injection-0.25', 'Wegovy injection', '0.25 mg', 34900),
  ('wegovy-injection-0.5', 'Wegovy injection', '0.5 mg', 34900),
  ('wegovy-injection-1', 'Wegovy injection', '1 mg', 49900),
  ('wegovy-injection-1.7', 'Wegovy injection', '1.7 mg', 49900),
  ('wegovy-injection-2.4', 'Wegovy injection', '2.4 mg', 49900),
  ('wegovy-injection-7.2', 'Wegovy injection', '7.2 mg', 54900),
  ('wegovy-tablet-1.5', 'Wegovy tablet', '1.5 mg', 29900),
  ('wegovy-tablet-4', 'Wegovy tablet', '4 mg', 34900),
  ('wegovy-tablet-9', 'Wegovy tablet', '9 mg', 44900),
  ('wegovy-tablet-25', 'Wegovy tablet', '25 mg', 44900),
  ('zepbound-injection-2.5', 'Zepbound injection', '2.5 mg', 44900),
  ('zepbound-injection-5', 'Zepbound injection', '5 mg', 54900),
  ('zepbound-injection-7.5', 'Zepbound injection', '7.5 mg', 59900),
  ('zepbound-injection-10', 'Zepbound injection', '10 mg', 59900),
  ('zepbound-injection-12.5', 'Zepbound injection', '12.5 mg', 59900),
  ('zepbound-injection-15', 'Zepbound injection', '15 mg', 59900),
  ('foundayo-tablet-0.8', 'Foundayo tablet', '0.8 mg', 29900),
  ('foundayo-tablet-2.5', 'Foundayo tablet', '2.5 mg', 34900),
  ('foundayo-tablet-5.5', 'Foundayo tablet', '5.5 mg', 44900),
  ('foundayo-tablet-9', 'Foundayo tablet', '9 mg', 44900),
  ('foundayo-tablet-14.5', 'Foundayo tablet', '14.5 mg', 44900),
  ('foundayo-tablet-17.2', 'Foundayo tablet', '17.2 mg', 44900);

create function public.update_branded_monthly_price(
  p_actor_id uuid, p_id text, p_expected_version integer, p_amount_cents integer
)
returns public.branded_monthly_prices
language plpgsql security definer set search_path = '' as $$
declare
  price public.branded_monthly_prices;
begin
  perform 1 from public.admin_roles where user_id = p_actor_id and role = 'owner' for share;
  if not found then raise exception 'Owner access required' using errcode = '42501'; end if;

  select * into price from public.branded_monthly_prices where id = p_id for update;
  if not found then raise exception 'Price unavailable' using errcode = 'P0002'; end if;
  if price.amount_cents = p_amount_cents then return price; end if;
  if price.version is distinct from p_expected_version then
    raise exception 'Price changed since it was loaded' using errcode = '40001';
  end if;

  update public.branded_monthly_prices
  set amount_cents = p_amount_cents, version = version + 1 where id = p_id returning * into price;
  insert into public.admin_audit_log (actor_id, action, object_type, object_id, result)
  values (p_actor_id, 'update_branded_price', 'pricing', p_id, 'success');
  return price;
end;
$$;

revoke all on function public.update_branded_monthly_price(uuid, text, integer, integer)
  from public, anon, authenticated;
grant execute on function public.update_branded_monthly_price(uuid, text, integer, integer)
  to service_role;

-- Keep the provider mapping with the amount the patient accepted.
alter table public.stripe_order_checkout add column checkout_offer jsonb;

create function public.reserve_legacy_stripe_checkout(
  p_user_id uuid, p_email text, p_mode text, p_account_id text, p_checkout_key text,
  p_med text, p_plan text, p_product_name text, p_amount_cents integer, p_result_url text, p_offer jsonb
)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  existing_id uuid;
  frozen_offer jsonb;
  new_id uuid;
begin
  if jsonb_typeof(p_offer) is distinct from 'object' or p_offer ? 'priceId'
  then raise exception 'Invalid legacy checkout configuration'; end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('stripe:' || p_mode || ':' || p_checkout_key, 0));
  select order_id, checkout_offer into existing_id, frozen_offer
  from public.stripe_order_checkout where checkout_key = p_checkout_key and payment_mode = p_mode;
  if frozen_offer is not null and frozen_offer is distinct from p_offer then
    raise exception 'Checkout quote changed' using errcode = '40001';
  end if;
  new_id := public.reserve_stripe_order_checkout(p_user_id, p_email, p_mode, p_account_id,
    p_checkout_key, p_med, p_plan, p_product_name, p_amount_cents, p_result_url);
  if existing_id is null then
    update public.stripe_order_checkout set checkout_offer = p_offer where order_id = new_id;
  end if;
  return new_id;
end;
$$;

revoke all on function public.reserve_legacy_stripe_checkout(uuid,text,text,text,text,text,text,text,integer,text,jsonb)
  from public, anon, authenticated;
grant execute on function public.reserve_legacy_stripe_checkout(uuid,text,text,text,text,text,text,text,integer,text,jsonb)
  to service_role;

create function public.reserve_branded_stripe_checkout(
  p_user_id uuid, p_email text, p_mode text, p_account_id text, p_checkout_key text,
  p_med text, p_price_id text, p_expected_amount_cents integer, p_result_url text, p_offer jsonb
)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  price public.branded_monthly_prices;
  existing_id uuid;
  frozen_amount integer;
  frozen_offer jsonb;
  new_id uuid;
begin
  if p_mode is null or p_mode not in ('test', 'live')
    or p_expected_amount_cents is null or p_expected_amount_cents < 4900
    or jsonb_typeof(p_offer) is distinct from 'object'
    or (p_offer ->> 'priceId') is distinct from p_price_id
  then raise exception 'Invalid branded checkout configuration'; end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('stripe:' || p_mode || ':' || p_checkout_key, 0));
  select order_id, amount_cents, checkout_offer into existing_id, frozen_amount, frozen_offer
  from public.stripe_order_checkout where checkout_key = p_checkout_key and payment_mode = p_mode;
  if existing_id is not null then
    if frozen_amount <> p_expected_amount_cents or frozen_offer is distinct from p_offer then
      raise exception 'Checkout quote changed' using errcode = '40001';
    end if;
    -- Reuse the existing validation for ownership, account, product and plan.
    return public.reserve_stripe_order_checkout(p_user_id, p_email, p_mode, p_account_id,
      p_checkout_key, p_med, '1', '', frozen_amount, p_result_url);
  end if;

  select * into price from public.branded_monthly_prices where id = p_price_id for share;
  if not found or price.amount_cents <> p_expected_amount_cents then
    raise exception 'Checkout quote changed' using errcode = '40001';
  end if;
  new_id := public.reserve_stripe_order_checkout(p_user_id, p_email, p_mode, p_account_id,
    p_checkout_key, p_med, '1', price.product || ' ' || price.strength, price.amount_cents, p_result_url);
  update public.stripe_order_checkout set checkout_offer = p_offer where order_id = new_id;
  return new_id;
end;
$$;

revoke all on function public.reserve_branded_stripe_checkout(uuid,text,text,text,text,text,text,integer,text,jsonb)
  from public, anon, authenticated;
grant execute on function public.reserve_branded_stripe_checkout(uuid,text,text,text,text,text,text,integer,text,jsonb)
  to service_role;
