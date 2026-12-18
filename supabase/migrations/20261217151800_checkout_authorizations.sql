-- Automatic capture stays the checkout default. A card hold is not a sale.
alter table public.stripe_order_checkout
  drop constraint stripe_order_checkout_payment_status_check,
  add constraint stripe_order_checkout_payment_status_check check (
    payment_status in ('pending','expired','authorized','released','paid','refunded')
  ),
  add column authorized_at timestamptz,
  add column authorization_event_id text,
  add constraint checkout_unique_authorization unique(stripe_account_id,authorization_event_id),
  add column authorization_check_at timestamptz,
  add column release_requested_at timestamptz,
  add column release_lease_until timestamptz;

create index checkout_authorization_due on public.stripe_order_checkout(authorization_check_at)
  where payment_status = 'authorized';

-- A released hold cancels the order without generating a refund receipt.
create trigger checkout_release_email
after update of payment_status on public.stripe_order_checkout
for each row when (old.payment_status = 'authorized' and new.payment_status = 'released')
execute function public.enqueue_checkout_email('cancellation');

-- A signed completed session and a matching, fully uncaptured PaymentIntent
-- are required. Never emit the payment email, grant intake or book revenue here.
create function public.record_checkout_authorization(
  p_mode text,p_account_id text,p_order_id uuid,p_session_id text,
  p_intent text,p_amount integer,p_event_id text
) returns text language plpgsql security definer set search_path = '' as $$
declare
  current_status text;
begin
  select q.payment_status into current_status
  from public.stripe_order_checkout q join public.orders o on o.id=q.order_id
  where q.order_id=p_order_id and q.stripe_account_id=p_account_id
    and q.payment_mode=p_mode and o.environment='stripe_' || p_mode
    and q.amount_cents=p_amount and o.total * 100=p_amount
    and (o.stripe_payment_intent_id is null or o.stripe_payment_intent_id=p_intent)
    and nullif(p_intent,'') is not null and nullif(p_event_id,'') is not null
    and nullif(p_session_id,'') is not null
  for update of q,o;
  if not found then raise exception 'Authorization does not match checkout'; end if;
  perform public.bind_stripe_order_session(p_order_id,p_account_id,p_session_id);
  if current_status not in ('pending','expired') then return 'ignored'; end if;

  -- Keep the signed hold ID outside the paid receipt ledger. Reminder windows,
  -- expiry and sales reports all consume the first confirmed payment receipt.
  if exists (select 1 from public.stripe_order_checkout_events
    where stripe_account_id=p_account_id and event_id=p_event_id) then return 'duplicate'; end if;
  update public.orders set status='authorized',stripe_payment_intent_id=p_intent
    where id=p_order_id and status in ('pending_payment','abandoned');
  if not found then raise exception 'Order cannot accept an authorization'; end if;
  update public.stripe_order_checkout set payment_status='authorized',
    authorized_at=now(), authorization_event_id=p_event_id,
    authorization_check_at=now() + interval '1 hour' where order_id=p_order_id;
  return 'authorized';
end;
$$;

-- Recheck the original binding under the order lock. A scheduler may reconcile
-- a hold at any time but cannot initiate release before the intake deadline.
create function public.reconcile_checkout_authorization(
  p_mode text,p_account_id text,p_order_id uuid,p_session_id text,p_intent text,p_amount integer,
  p_result text,p_actor_id uuid,p_unopened boolean
) returns text language plpgsql security definer set search_path = '' as $$
declare
  payment public.stripe_order_checkout%rowtype;
  deadline timestamptz;
begin
  if p_actor_id is not null then
    perform public.require_refund_operator(p_actor_id,p_mode,p_account_id);
  end if;
  select q.* into payment
  from public.stripe_order_checkout q join public.orders o on o.id=q.order_id
  where q.order_id=p_order_id and q.payment_mode=p_mode and q.stripe_account_id=p_account_id
    and o.environment='stripe_' || p_mode and o.stripe_payment_intent_id=p_intent
    and o.stripe_session_id=p_session_id and o.total*100=p_amount and q.amount_cents=p_amount
    and q.refund_requested_at is null and q.refund_status is null
    and ((q.payment_status='authorized' and o.status='authorized') or
         (q.payment_status='released' and o.status='cancelled'))
  for update of q,o;
  if not found then return 'unavailable'; end if;
  if payment.payment_status='released' then return 'released'; end if;
  deadline := public.checkout_window_end(payment.authorized_at);
  if deadline is null or exists (select 1 from public.stripe_order_refunds where order_id=p_order_id)
    or exists (select 1 from public.stripe_admin_refund_requests where order_id=p_order_id)
    or exists (select 1 from public.beluga_visits where order_id=p_order_id and environment=p_mode)
    or exists (select 1 from public.beluga_webhook_events
      where master_id='legacyrx_' || p_order_id::text and environment=p_mode)
    then return 'unavailable'; end if;

  if p_result in ('released','paid') then
    if p_result = 'paid' then
      -- Promote the signed session only when Stripe confirms full capture.
      -- The worker and a redelivered session share this receipt and order lock.
      insert into public.stripe_order_checkout_events(stripe_account_id,event_id,order_id,event_type)
        values (p_account_id,payment.authorization_event_id,p_order_id,'checkout.session.completed')
        on conflict (stripe_account_id,event_id) do nothing;
      if not found and not exists (
        select 1 from public.stripe_order_checkout_events where stripe_account_id=p_account_id
          and event_id=payment.authorization_event_id and order_id=p_order_id
          and event_type='checkout.session.completed'
      ) then raise exception 'Authorization receipt does not match payment'; end if;
    end if;
    update public.stripe_order_checkout set payment_status=p_result,authorization_check_at=null,
      release_lease_until=null where order_id=p_order_id;
    update public.orders set status=case when p_result='released' then 'cancelled' else 'paid' end
      where id=p_order_id;
    insert into public.admin_audit_log(actor_id,action,object_type,object_id,result)
      values (p_actor_id,p_mode || '_authorization_' || p_result,'order',p_order_id::text,'success');
    return p_result;
  end if;
  if p_result is distinct from 'authorized' or not public.refund_actions_enabled(p_mode,p_account_id)
    then return 'unavailable'; end if;
  if p_actor_id is null and payment.release_requested_at is null then
    if deadline > now() then return 'authorized'; end if;
    if p_unopened is not true then return 'verify_intake'; end if;
  end if;
  if payment.release_lease_until > now() then return 'processing'; end if;
  update public.stripe_order_checkout set release_requested_at=coalesce(release_requested_at,now()),
    release_lease_until=now()+interval '5 minutes',authorization_check_at=now()+interval '5 minutes'
    where order_id=p_order_id;
  insert into public.admin_audit_log(actor_id,action,object_type,object_id,result)
    values(p_actor_id,p_mode || '_request_authorization_release','order',p_order_id::text,'success');
  return 'release';
end;
$$;

-- A completed session can arrive after capture or be redelivered after we
-- registered the hold. Choose the transition under the same lock as the worker.
create or replace function public.apply_stripe_order_checkout_event(
  p_event_id text, p_event_type text, p_mode text, p_account_id text, p_order_id uuid, p_session_id text,
  p_payment_intent_id text, p_amount_cents integer, p_currency text
) returns text language plpgsql security definer set search_path = '' as $$
declare
  current_status text;
  hold_event_id text;
  completed boolean := p_event_type = 'checkout.session.completed';
begin
  select q.payment_status,q.authorization_event_id into current_status,hold_event_id
  from public.stripe_order_checkout q join public.orders o on o.id=q.order_id
  where q.order_id=p_order_id and q.payment_mode=p_mode and q.stripe_account_id=p_account_id
    and o.environment='stripe_' || p_mode and q.amount_cents=p_amount_cents
    and p_currency='usd' and nullif(p_session_id,'') is not null and nullif(p_event_id,'') is not null
    and (o.stripe_session_id is null or o.stripe_session_id=p_session_id)
    and (p_event_type='checkout.session.expired' or (completed and nullif(p_payment_intent_id,'') is not null
      and (o.stripe_payment_intent_id is null or o.stripe_payment_intent_id=p_payment_intent_id)))
  for update of q,o;
  if not found then raise exception 'Checkout event does not match order'; end if;

  -- Only a replay of the signed hold can promote it here. Other event IDs
  -- must not create a paid receipt or start a deadline for an uncaptured hold.
  if completed and current_status='released' then return 'ignored'; end if;
  if completed and current_status='authorized' then
    if p_event_id is distinct from hold_event_id then return 'ignored'; end if;
    if public.reconcile_checkout_authorization(p_mode,p_account_id,p_order_id,p_session_id,
      p_payment_intent_id,p_amount_cents,'paid',null,false) is distinct from 'paid'
    then raise exception 'Could not confirm checkout capture'; end if;
    return 'applied';
  end if;

  insert into public.stripe_order_checkout_events(stripe_account_id,event_id,order_id,event_type)
    values (p_account_id,p_event_id,p_order_id,p_event_type) on conflict (stripe_account_id,event_id) do nothing;
  if not found then return 'duplicate'; end if;
  perform public.bind_stripe_order_session(p_order_id,p_account_id,p_session_id);
  if completed and current_status in ('pending','expired') then
    update public.stripe_order_checkout set payment_status='paid' where order_id=p_order_id;
    update public.orders set stripe_payment_intent_id=p_payment_intent_id,
      status=case when status in ('pending_payment','abandoned') then 'paid' else status end where id=p_order_id;
  elsif not completed and current_status='pending' then
    update public.stripe_order_checkout set payment_status='expired' where order_id=p_order_id;
    update public.orders set status='abandoned' where id=p_order_id and status='pending_payment';
  else
    return 'ignored';
  end if;
  return 'applied';
end;
$$;

revoke all on function public.record_checkout_authorization(text,text,uuid,text,text,integer,text),
  public.reconcile_checkout_authorization(text,text,uuid,text,text,integer,text,uuid,boolean)
  from public,anon,authenticated,service_role;
grant execute on function public.record_checkout_authorization(text,text,uuid,text,text,integer,text),
  public.reconcile_checkout_authorization(text,text,uuid,text,text,integer,text,uuid,boolean) to service_role;
