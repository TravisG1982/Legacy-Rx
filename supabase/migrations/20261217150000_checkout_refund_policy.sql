-- An existing checkout is not evidence of acknowledgement. Leave history untouched.
ALTER TABLE public.stripe_order_checkout
  ADD COLUMN refund_policy_version text,
  ADD COLUMN refund_policy_accepted_at timestamptz,
  ADD COLUMN consultation_fee_cents integer,
  ADD CONSTRAINT stripe_checkout_refund_policy_complete CHECK (
    (refund_policy_version IS NULL AND refund_policy_accepted_at IS NULL AND consultation_fee_cents IS NULL)
    OR (
      refund_policy_version IS NOT NULL AND length(btrim(refund_policy_version)) BETWEEN 1 AND 64
      AND refund_policy_accepted_at IS NOT NULL
      AND consultation_fee_cents IS NOT NULL AND consultation_fee_cents BETWEEN 0 AND amount_cents
    )
  );

-- Serialize with payment webhooks and parallel checkout clicks. Keep the original
-- acknowledgement, including its timestamp, on retries of the same order.
CREATE FUNCTION public.accept_checkout_refund_policy(
  p_order_id uuid, p_mode text, p_account_id text, p_amount_cents integer,
  p_version text, p_consultation_fee_cents integer
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  payment public.stripe_order_checkout%ROWTYPE;
BEGIN
  SELECT * INTO payment FROM public.stripe_order_checkout
    WHERE order_id = p_order_id AND payment_mode = p_mode AND stripe_account_id = p_account_id
      AND amount_cents = p_amount_cents AND payment_status = 'pending'
    FOR UPDATE;
  IF NOT FOUND OR p_version IS NULL OR p_consultation_fee_cents IS NULL THEN
    RETURN false;
  END IF;
  IF payment.refund_policy_accepted_at IS NOT NULL THEN
    RETURN payment.refund_policy_version = p_version
      AND payment.consultation_fee_cents = p_consultation_fee_cents;
  END IF;
  UPDATE public.stripe_order_checkout
    SET refund_policy_version = p_version, refund_policy_accepted_at = now(),
        consultation_fee_cents = p_consultation_fee_cents
    WHERE order_id = p_order_id;
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.accept_checkout_refund_policy(uuid, text, text, integer, text, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.accept_checkout_refund_policy(uuid, text, text, integer, text, integer)
  TO service_role;
