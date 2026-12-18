create function public.claim_beluga_cancellation(
  p_mode text,
  p_actor_id uuid, p_order_id uuid, p_account_id text, p_can_start boolean
)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  current_state text;
  visit_id text;
begin
  perform public.require_refund_operator(p_actor_id,p_mode,p_account_id);

  perform 1 from public.stripe_order_checkout q
  where q.order_id = p_order_id and q.stripe_account_id = p_account_id and q.payment_mode = p_mode
  for update;
  if not found then raise exception 'Stripe payment unavailable'; end if;

  current_state := public.admin_refund_payment(p_mode,p_order_id, p_account_id) ->> 'cancellation';
  if current_state in ('canceled', 'resolved', 'uncertain') then
    return jsonb_build_object('state', current_state);
  end if;
  if current_state is distinct from 'ready' or p_can_start is distinct from true then
    return jsonb_build_object('state', 'unavailable');
  end if;

  select master_id into strict visit_id from public.beluga_visits
  where order_id = p_order_id and environment = p_mode and creation_status = 'created';
  insert into public.beluga_order_cancellations(order_id, master_id) values (p_order_id, visit_id);
  insert into public.admin_audit_log(actor_id, action, object_type, object_id, result)
  values (p_actor_id,  'request_' || case when p_mode = 'test' then 'sandbox' else 'live' end || '_beluga_cancellation', 'order', p_order_id::text, 'success');
  return jsonb_build_object('state', 'claimed', 'masterId', visit_id);
end;
$$;

create function public.claim_admin_refund(
  p_mode text,
  p_actor_id uuid, p_order_id uuid, p_account_id text, p_request_id uuid,
  p_amount_cents integer, p_expected_available_cents integer
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  intent_id text;
  existing public.stripe_admin_refund_requests%rowtype;
  payment jsonb;
begin
  perform public.require_refund_operator(p_actor_id,p_mode,p_account_id);

  select o.stripe_payment_intent_id into intent_id
  from public.stripe_order_checkout q join public.orders o on o.id = q.order_id
  where q.order_id = p_order_id and q.stripe_account_id = p_account_id
    and q.payment_mode = p_mode and o.environment = 'stripe_' || p_mode
    and q.payment_status in ('paid', 'refunded') and o.stripe_payment_intent_id is not null
  for update of q;
  if not found then raise exception 'Stripe payment unavailable' using errcode = 'P0002'; end if;

  select * into existing from public.stripe_admin_refund_requests where id = p_request_id;
  if found then
    if existing.order_id <> p_order_id or existing.amount_cents is distinct from p_amount_cents then
      raise exception 'Refund request does not match' using errcode = '22023';
    end if;
    if existing.closed_at is not null then
      raise exception 'Refund request is closed' using errcode = '22023';
    end if;
  else
    payment := public.admin_refund_payment(p_mode,p_order_id, p_account_id);
    if p_amount_cents is null or p_amount_cents <= 0
      or p_expected_available_cents is distinct from (payment ->> 'availableCents')::integer
      or p_amount_cents > p_expected_available_cents
      or payment -> 'active' is distinct from 'null'::jsonb
    then raise exception 'Refund amount or balance changed' using errcode = '22023'; end if;

    insert into public.stripe_admin_refund_requests (id, order_id, actor_id, amount_cents)
    values (p_request_id, p_order_id, p_actor_id, p_amount_cents)
    returning * into existing;

    insert into public.admin_audit_log(actor_id, action, object_type, object_id, result)
    values (p_actor_id,  'request_' || case when p_mode = 'test' then 'sandbox' else 'live' end || '_refund', 'order', p_order_id::text, 'success');
  end if;

  return jsonb_build_object('createdAt', existing.created_at, 'paymentIntent', intent_id,
    'refundId', existing.stripe_refund_id);
end;
$$;

create function public.close_admin_refund(
  p_mode text,
  p_actor_id uuid, p_order_id uuid, p_account_id text, p_request_id uuid
) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.require_refund_operator(p_actor_id,p_mode,p_account_id);

  perform 1 from public.stripe_order_checkout q join public.orders o on o.id = q.order_id
  where q.order_id = p_order_id and q.stripe_account_id = p_account_id
    and q.payment_mode = p_mode and o.environment = 'stripe_' || p_mode
  for update of q;
  if not found then raise exception 'Stripe payment unavailable' using errcode = 'P0002'; end if;

  update public.stripe_admin_refund_requests set closed_at = now()
  where id = p_request_id and order_id = p_order_id and stripe_refund_id is null
    and closed_at is null and created_at <= now() - interval '24 hours';
  if found then
    insert into public.admin_audit_log(actor_id, action, object_type, object_id, result)
    values (p_actor_id,  'close_' || case when p_mode = 'test' then 'sandbox' else 'live' end || '_refund_request', 'order', p_order_id::text, 'success');
  elsif not exists (select 1 from public.stripe_admin_refund_requests
      where id = p_request_id and order_id = p_order_id and closed_at is not null) then
    raise exception 'Refund request is not eligible to close' using errcode = '22023';
  end if;
end;
$$;

create function public.save_admin_refund(
  p_mode text,
  p_request_id uuid, p_order_id uuid, p_account_id text, p_payment_intent_id text,
  p_amount_cents integer, p_currency text, p_refund_id text, p_refund_status text
) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.stripe_order_checkout q join public.orders o on o.id = q.order_id
  where q.order_id = p_order_id and q.stripe_account_id = p_account_id
    and q.payment_mode = p_mode and o.environment = 'stripe_' || p_mode
  for update of q;
  if not found then raise exception 'Stripe payment unavailable'; end if;

  update public.stripe_admin_refund_requests
  set stripe_refund_id = p_refund_id, closed_at = null
  where id = p_request_id and order_id = p_order_id and amount_cents = p_amount_cents
    and (stripe_refund_id is null or stripe_refund_id = p_refund_id);
  if not found then raise exception 'Refund does not match the request'; end if;

  perform public.save_stripe_order_refund(p_order_id, p_account_id, p_mode, p_payment_intent_id,
    p_amount_cents, p_currency, p_refund_id, p_refund_status);
end;
$$;

revoke all on function public.claim_beluga_cancellation(text,uuid,uuid,text,boolean),
  public.claim_admin_refund(text,uuid,uuid,text,uuid,integer,integer),
  public.close_admin_refund(text,uuid,uuid,text,uuid),
  public.save_admin_refund(text,uuid,uuid,text,text,integer,text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.claim_beluga_cancellation(text,uuid,uuid,text,boolean),
  public.claim_admin_refund(text,uuid,uuid,text,uuid,integer,integer),
  public.close_admin_refund(text,uuid,uuid,text,uuid),
  public.save_admin_refund(text,uuid,uuid,text,text,integer,text,text,text) to service_role;

-- Keep old server functions test-only across the deploy.
create or replace function public.admin_sandbox_refund_payment(p_order_id uuid, p_account_id text)
returns jsonb
language sql security invoker set search_path = '' as $$
  -- Hide the old cancellation controls without removing manual refund access.
  select details || jsonb_build_object(
    'cancellation', case when details->>'cancellation' = 'ready' then 'unavailable'
                         else details->>'cancellation' end,
    'canResumeCancellationRefund', false
  )
  from public.admin_refund_payment('test',p_order_id,p_account_id) as payment(details);
$$;

create or replace function public.claim_admin_sandbox_refund(
  p_actor_id uuid, p_order_id uuid, p_account_id text, p_request_id uuid,
  p_amount_cents integer, p_expected_available_cents integer
) returns jsonb
language sql security invoker set search_path = '' as $$
  select public.claim_admin_refund('test',p_actor_id,p_order_id,p_account_id,p_request_id,p_amount_cents,p_expected_available_cents);
$$;

create or replace function public.close_admin_sandbox_refund(
  p_actor_id uuid, p_order_id uuid, p_account_id text, p_request_id uuid
) returns void
language sql security invoker set search_path = '' as $$
  select public.close_admin_refund('test',p_actor_id,p_order_id,p_account_id,p_request_id);
$$;

create or replace function public.save_admin_sandbox_refund(
  p_request_id uuid, p_order_id uuid, p_account_id text, p_payment_intent_id text,
  p_amount_cents integer, p_currency text, p_refund_id text, p_refund_status text
) returns void
language sql security invoker set search_path = '' as $$
  select public.save_admin_refund('test',p_request_id,p_order_id,p_account_id,p_payment_intent_id,p_amount_cents,p_currency,p_refund_id,p_refund_status);
$$;
