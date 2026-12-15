-- Order-backed LegacyRX Stripe Checkout. Test and live payment state stay isolated.
CREATE TABLE public.stripe_order_checkout (
  order_id uuid PRIMARY KEY REFERENCES public.orders(id),
  checkout_key text NOT NULL,
  payment_mode text NOT NULL CHECK (payment_mode IN ('test', 'live')),
  stripe_account_id text NOT NULL CHECK (stripe_account_id ~ '^acct_[A-Za-z0-9]+$'),
  result_url text NOT NULL,
  amount_cents integer NOT NULL CHECK (amount_cents > 0),
  payment_status text NOT NULL DEFAULT 'pending' CHECK (payment_status IN ('pending', 'expired', 'paid', 'refunded')),
  refund_requested_at timestamptz,
  refund_id text UNIQUE,
  refund_status text CHECK (refund_status IN ('pending', 'succeeded', 'failed')),
  UNIQUE (checkout_key, payment_mode)
);

CREATE TABLE public.stripe_order_checkout_events (
  stripe_account_id text NOT NULL,
  event_id text NOT NULL,
  order_id uuid NOT NULL REFERENCES public.stripe_order_checkout(order_id),
  event_type text NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (stripe_account_id, event_id)
);

ALTER TABLE public.stripe_order_checkout ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stripe_order_checkout_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.stripe_order_checkout, public.stripe_order_checkout_events
  FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.stripe_order_checkout, public.stripe_order_checkout_events TO service_role;

CREATE UNIQUE INDEX stripe_order_checkout_payment_intent_uidx
  ON public.orders(environment, stripe_payment_intent_id)
  WHERE environment IN ('stripe_test', 'stripe_live') AND stripe_payment_intent_id IS NOT NULL;

CREATE FUNCTION public.reserve_stripe_order_checkout(
  p_user_id uuid, p_email text, p_mode text, p_account_id text, p_checkout_key text, p_med text, p_plan text,
  p_product_name text, p_amount_cents integer, p_result_url text
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  existing record;
  new_order_id uuid;
BEGIN
  IF p_mode IS NULL OR p_mode NOT IN ('test', 'live') OR p_amount_cents <= 0
    OR (p_mode = 'test' AND p_user_id IS NULL) THEN
    RAISE EXCEPTION 'Invalid checkout configuration';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('stripe:' || p_mode || ':' || p_checkout_key, 0));
  SELECT o.id, o.user_id, o.medication, o.plan_id, q.stripe_account_id INTO existing
    FROM public.stripe_order_checkout q JOIN public.orders o ON o.id = q.order_id
    WHERE q.checkout_key = p_checkout_key AND q.payment_mode = p_mode;
  IF FOUND THEN
    IF existing.user_id IS DISTINCT FROM p_user_id OR existing.medication <> p_med OR existing.plan_id <> p_plan
      OR existing.stripe_account_id IS DISTINCT FROM p_account_id THEN
      RAISE EXCEPTION 'Checkout does not match the assessment, account or selected plan';
    END IF;
    RETURN existing.id;
  END IF;

  new_order_id := gen_random_uuid();
  INSERT INTO public.orders(id, order_number, user_id, email, medication, plan_id, product_id,
    product_name, subtotal, total, payment_mode, environment, status)
  VALUES (new_order_id, (CASE p_mode WHEN 'test' THEN 'QA-' ELSE 'LRX-' END) || new_order_id, p_user_id,
    CASE p_mode WHEN 'test' THEN 'qa+' || p_user_id || '@example.test' ELSE lower(btrim(p_email)) END,
    p_med, p_plan, p_med, p_product_name, p_amount_cents / 100.0, p_amount_cents / 100.0,
    p_mode, 'stripe_' || p_mode, 'pending_payment');
  INSERT INTO public.stripe_order_checkout(order_id, result_url, checkout_key, payment_mode, stripe_account_id, amount_cents)
    VALUES (new_order_id, p_result_url, p_checkout_key, p_mode, p_account_id, p_amount_cents);
  RETURN new_order_id;
END;
$$;

CREATE FUNCTION public.bind_stripe_order_session(p_order_id uuid, p_account_id text, p_session_id text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  existing_session text;
BEGIN
  PERFORM 1 FROM public.stripe_order_checkout
    WHERE order_id = p_order_id AND stripe_account_id = p_account_id FOR UPDATE;
  IF NOT FOUND OR p_session_id IS NULL THEN RAISE EXCEPTION 'Stripe checkout unavailable'; END IF;
  SELECT stripe_session_id INTO existing_session FROM public.orders WHERE id = p_order_id;
  IF existing_session IS NULL THEN
    UPDATE public.orders SET stripe_session_id = p_session_id WHERE id = p_order_id;
  ELSIF existing_session <> p_session_id THEN
    RAISE EXCEPTION 'Stripe checkout already has a different session';
  END IF;
END;
$$;

CREATE FUNCTION public.apply_stripe_order_checkout_event(
  p_event_id text, p_event_type text, p_mode text, p_account_id text, p_order_id uuid, p_session_id text,
  p_payment_intent_id text, p_amount_cents integer, p_currency text
) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  payment public.stripe_order_checkout%ROWTYPE;
  existing_payment_id text;
BEGIN
  SELECT * INTO payment FROM public.stripe_order_checkout
    WHERE order_id = p_order_id AND payment_mode = p_mode AND stripe_account_id = p_account_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Checkout order unavailable'; END IF;
  SELECT stripe_payment_intent_id INTO existing_payment_id FROM public.orders WHERE id = p_order_id;
  IF p_event_type NOT IN ('checkout.session.completed', 'checkout.session.expired')
    OR p_session_id IS NULL OR p_currency IS DISTINCT FROM 'usd' OR p_amount_cents IS DISTINCT FROM payment.amount_cents
    OR (p_event_type = 'checkout.session.completed' AND (
      p_payment_intent_id IS NULL OR
      (existing_payment_id IS NOT NULL AND existing_payment_id <> p_payment_intent_id)
    ))
  THEN RAISE EXCEPTION 'Checkout event does not match order'; END IF;
  INSERT INTO public.stripe_order_checkout_events(stripe_account_id, event_id, order_id, event_type)
    VALUES (p_account_id, p_event_id, p_order_id, p_event_type) ON CONFLICT (stripe_account_id, event_id) DO NOTHING;
  IF NOT FOUND THEN RETURN 'duplicate'; END IF;

  -- Use the same lock to bind identifiers from the redirect handler and from the webhook.
  PERFORM public.bind_stripe_order_session(p_order_id, p_account_id, p_session_id);
  IF p_event_type = 'checkout.session.completed' AND payment.payment_status IN ('pending', 'expired') THEN
    UPDATE public.stripe_order_checkout SET payment_status = 'paid' WHERE order_id = p_order_id;
    UPDATE public.orders SET stripe_payment_intent_id = p_payment_intent_id,
      status = CASE WHEN status IN ('pending_payment', 'abandoned') THEN 'paid' ELSE status END WHERE id = p_order_id;
  ELSIF p_event_type = 'checkout.session.expired' AND payment.payment_status = 'pending' THEN
    UPDATE public.stripe_order_checkout SET payment_status = 'expired' WHERE order_id = p_order_id;
    UPDATE public.orders SET status = 'abandoned' WHERE id = p_order_id AND status = 'pending_payment';
  ELSE
    RETURN 'ignored';
  END IF;
  RETURN 'applied';
END;
$$;

CREATE FUNCTION public.claim_stripe_order_refund(p_order_id uuid, p_account_id text, p_mode text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  UPDATE public.stripe_order_checkout q SET refund_requested_at = coalesce(q.refund_requested_at, now())
    FROM public.orders o WHERE q.order_id = p_order_id AND o.id = q.order_id
    AND q.stripe_account_id = p_account_id AND q.payment_mode = p_mode
    AND q.payment_status IN ('paid', 'refunded') AND o.stripe_payment_intent_id IS NOT NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Only a matched confirmed payment can be refunded'; END IF;
END;
$$;

CREATE FUNCTION public.save_stripe_order_refund(
  p_order_id uuid, p_account_id text, p_mode text, p_payment_intent_id text, p_amount_cents integer, p_currency text,
  p_refund_id text, p_refund_status text
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  payment public.stripe_order_checkout%ROWTYPE;
BEGIN
  SELECT q.* INTO payment FROM public.stripe_order_checkout q JOIN public.orders o ON o.id = q.order_id
    WHERE o.id = p_order_id AND q.stripe_account_id = p_account_id AND q.payment_mode = p_mode
      AND q.payment_status IN ('paid', 'refunded')
      AND o.stripe_payment_intent_id = p_payment_intent_id AND p_currency = 'usd' AND q.amount_cents = p_amount_cents
    FOR UPDATE OF q;
  IF NOT FOUND OR payment.refund_requested_at IS NULL OR p_refund_id IS NULL
    OR p_refund_status IS NULL OR p_refund_status NOT IN ('pending', 'succeeded', 'failed')
    OR (payment.refund_id IS NOT NULL AND payment.refund_id <> p_refund_id)
  THEN RAISE EXCEPTION 'Refund does not match checkout'; END IF;

  IF payment.refund_status = 'failed' OR (payment.refund_status = 'succeeded' AND p_refund_status = 'pending') THEN
    RETURN;
  END IF;
  UPDATE public.stripe_order_checkout SET refund_id = p_refund_id, refund_status = p_refund_status WHERE order_id = p_order_id;
  IF p_refund_status = 'succeeded' THEN
    UPDATE public.stripe_order_checkout SET payment_status = 'refunded' WHERE order_id = p_order_id;
    UPDATE public.orders SET status = 'refunded' WHERE id = p_order_id AND status = 'paid';
  ELSIF p_refund_status = 'failed' AND payment.payment_status = 'refunded' THEN
    UPDATE public.stripe_order_checkout SET payment_status = 'paid' WHERE order_id = p_order_id;
    UPDATE public.orders SET status = 'paid' WHERE id = p_order_id AND status = 'refunded';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.reserve_stripe_order_checkout(uuid,text,text,text,text,text,text,text,integer,text),
  public.apply_stripe_order_checkout_event(text,text,text,text,uuid,text,text,integer,text),
  public.bind_stripe_order_session(uuid,text,text),
  public.claim_stripe_order_refund(uuid,text,text),
  public.save_stripe_order_refund(uuid,text,text,text,integer,text,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_stripe_order_checkout(uuid,text,text,text,text,text,text,text,integer,text),
  public.apply_stripe_order_checkout_event(text,text,text,text,uuid,text,text,integer,text),
  public.bind_stripe_order_session(uuid,text,text),
  public.claim_stripe_order_refund(uuid,text,text),
  public.save_stripe_order_refund(uuid,text,text,text,integer,text,text,text) TO service_role;
