-- Validate the winning provider identity after the unique-key insert.
CREATE OR REPLACE FUNCTION private.attach_billing_checkout_remote(
  p_intent_id uuid,
  p_external_subscription_id text,
  p_checkout_url text
)
RETURNS text
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_intent billing.checkout_intents%ROWTYPE;
  v_customer_id uuid;
  v_existing_account_id uuid;
  v_existing_plan_id uuid;
  v_subscription_status billing.subscription_status;
BEGIN
  IF NULLIF(btrim(p_external_subscription_id), '') IS NULL THEN
    RAISE EXCEPTION 'billing_required_external_subscription_id_missing';
  END IF;
  IF p_checkout_url IS NOT NULL
    AND (char_length(p_checkout_url) > 2048 OR p_checkout_url !~ '^https://') THEN
    RAISE EXCEPTION 'billing_checkout_url_invalid';
  END IF;

  SELECT * INTO v_intent
  FROM billing.checkout_intents
  WHERE id = p_intent_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'billing_checkout_intent_not_found'; END IF;
  IF v_intent.status NOT IN ('reserved', 'pending', 'needs_review') THEN
    RAISE EXCEPTION 'billing_checkout_intent_not_attachable';
  END IF;
  IF v_intent.external_subscription_id IS NOT NULL
    AND v_intent.external_subscription_id <> btrim(p_external_subscription_id) THEN
    RAISE EXCEPTION 'billing_checkout_remote_identity_mismatch';
  END IF;

  INSERT INTO billing.customers (account_id, provider)
  VALUES (v_intent.account_id, v_intent.provider)
  ON CONFLICT (account_id, provider) DO UPDATE SET updated_at = now()
  RETURNING id INTO v_customer_id;

  INSERT INTO billing.subscriptions (
    customer_id, plan_id, status, provider, external_subscription_id
  ) VALUES (
    v_customer_id, v_intent.plan_id, 'incomplete', v_intent.provider,
    btrim(p_external_subscription_id)
  )
  ON CONFLICT (provider, external_subscription_id)
    WHERE external_subscription_id IS NOT NULL
  DO NOTHING;

  SELECT customer.account_id, subscription.plan_id, subscription.status
  INTO v_existing_account_id, v_existing_plan_id, v_subscription_status
  FROM billing.subscriptions AS subscription
  JOIN billing.customers AS customer ON customer.id = subscription.customer_id
  WHERE subscription.provider = v_intent.provider
    AND subscription.external_subscription_id = btrim(p_external_subscription_id)
  FOR SHARE OF subscription;

  IF NOT FOUND OR v_existing_account_id IS DISTINCT FROM v_intent.account_id
    OR v_existing_plan_id IS DISTINCT FROM v_intent.plan_id THEN
    RAISE EXCEPTION 'billing_checkout_remote_identity_already_claimed';
  END IF;

  UPDATE billing.checkout_intents
  SET external_subscription_id = btrim(p_external_subscription_id),
      checkout_url = COALESCE(p_checkout_url, checkout_url),
      lease_expires_at = NULL,
      failure_code = NULL,
      status = CASE
        WHEN v_subscription_status IN ('active', 'trialing', 'past_due', 'paused') THEN 'confirmed'
        WHEN v_subscription_status IN ('canceled', 'unpaid') THEN 'canceled'
        ELSE 'pending'
      END
  WHERE id = p_intent_id;

  RETURN 'attached';
END;
$$;

CREATE OR REPLACE FUNCTION public.create_billing_provisional_subscription(
  p_account_id uuid,
  p_plan_id uuid,
  p_external_preapproval_id text
)
RETURNS text
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_customer_id uuid;
  v_external_preapproval_id text;
BEGIN
  v_external_preapproval_id := NULLIF(btrim(p_external_preapproval_id), '');

  IF v_external_preapproval_id IS NULL THEN
    RAISE EXCEPTION 'billing_required_external_preapproval_id_missing';
  END IF;

  INSERT INTO billing.customers (account_id, provider)
  VALUES (p_account_id, 'mercadopago')
  ON CONFLICT (account_id, provider) DO UPDATE
  SET updated_at = now()
  RETURNING id INTO v_customer_id;

  INSERT INTO billing.subscriptions (
    customer_id,
    plan_id,
    status,
    current_period_start,
    current_period_end,
    cancel_at_period_end,
    canceled_at,
    provider,
    external_subscription_id
  )
  VALUES (
    v_customer_id,
    p_plan_id,
    'incomplete',
    NULL,
    NULL,
    false,
    NULL,
    'mercadopago',
    v_external_preapproval_id
  )
  ON CONFLICT (provider, external_subscription_id)
    WHERE external_subscription_id IS NOT NULL
  DO NOTHING;

  PERFORM 1
  FROM billing.subscriptions
  WHERE provider = 'mercadopago'
    AND external_subscription_id = v_external_preapproval_id
    AND customer_id = v_customer_id
    AND plan_id = p_plan_id
  FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'billing_checkout_remote_identity_already_claimed';
  END IF;

  RETURN 'applied';
END;
$$;
