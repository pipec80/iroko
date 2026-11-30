-- Reject conflicting provider identities inside the reducer transaction.
CREATE OR REPLACE FUNCTION public.apply_subscription_created(
  p_provider                 text,
  p_external_event_id        text,
  p_account_id               uuid,
  p_plan_id                  uuid,
  p_external_subscription_id text,
  p_status                   billing.subscription_status,
  p_current_period_start     timestamptz,
  p_current_period_end       timestamptz,
  p_cancel_at_period_end     boolean,
  p_external_customer_id     text,
  p_payload                  jsonb
)
RETURNS text
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_customer_id uuid;
BEGIN
  IF NULLIF(btrim(p_provider), '') IS NULL
    OR NULLIF(btrim(p_external_event_id), '') IS NULL
    OR NULLIF(btrim(p_external_subscription_id), '') IS NULL THEN
    RAISE EXCEPTION 'billing_required_provider_event_or_subscription_id_missing';
  END IF;

  INSERT INTO billing.events (
    event_type,
    provider,
    external_event_id,
    payload,
    processed_at
  )
  VALUES (
    'subscription_created',
    p_provider,
    p_external_event_id,
    COALESCE(p_payload, '{}'::jsonb),
    now()
  )
  ON CONFLICT (provider, external_event_id) DO NOTHING;

  IF NOT FOUND THEN
    RETURN 'duplicate';
  END IF;

  INSERT INTO billing.customers (account_id, provider, external_id)
  VALUES (
    p_account_id,
    p_provider,
    NULLIF(btrim(p_external_customer_id), '')
  )
  ON CONFLICT (account_id, provider) DO UPDATE
  SET external_id = COALESCE(EXCLUDED.external_id, billing.customers.external_id),
      updated_at = now()
  RETURNING id INTO v_customer_id;

  INSERT INTO billing.subscriptions (
    customer_id,
    plan_id,
    status,
    current_period_start,
    current_period_end,
    cancel_at_period_end,
    provider,
    external_subscription_id
  )
  VALUES (
    v_customer_id,
    p_plan_id,
    p_status,
    p_current_period_start,
    p_current_period_end,
    p_cancel_at_period_end,
    p_provider,
    p_external_subscription_id
  )
  ON CONFLICT (provider, external_subscription_id)
    WHERE external_subscription_id IS NOT NULL
  DO UPDATE
  SET plan_id = EXCLUDED.plan_id,
      status = EXCLUDED.status,
      current_period_start = CASE
        WHEN EXCLUDED.current_period_start IS NOT NULL
          AND EXCLUDED.current_period_end IS NOT NULL
          AND EXCLUDED.current_period_end > EXCLUDED.current_period_start
          AND (
            billing.subscriptions.current_period_end IS NULL
            OR EXCLUDED.current_period_end > billing.subscriptions.current_period_end
          )
          THEN EXCLUDED.current_period_start
        ELSE billing.subscriptions.current_period_start
      END,
      current_period_end = CASE
        WHEN EXCLUDED.current_period_start IS NOT NULL
          AND EXCLUDED.current_period_end IS NOT NULL
          AND EXCLUDED.current_period_end > EXCLUDED.current_period_start
          AND (
            billing.subscriptions.current_period_end IS NULL
            OR EXCLUDED.current_period_end > billing.subscriptions.current_period_end
          )
          THEN EXCLUDED.current_period_end
        ELSE billing.subscriptions.current_period_end
      END,
      cancel_at_period_end = EXCLUDED.cancel_at_period_end
  WHERE billing.subscriptions.customer_id = EXCLUDED.customer_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'billing_subscription_identity_conflict' USING ERRCODE = 'P4B01';
  END IF;

  RETURN 'applied';
END;
$$;

CREATE OR REPLACE FUNCTION public.apply_invoice_paid(
  p_provider                 text,
  p_external_event_id        text,
  p_account_id               uuid,
  p_external_subscription_id text,
  p_external_invoice_id      text,
  p_external_payment_id      text,
  p_amount_paid              integer,
  p_currency                 char(3),
  p_period_start             timestamptz,
  p_period_end               timestamptz,
  p_paid_at                  timestamptz,
  p_hosted_url               text,
  p_pdf_url                  text,
  p_payload                  jsonb
)
RETURNS text
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_customer_id     uuid;
  v_subscription_id uuid;
  v_invoice_id      uuid;
BEGIN
  IF NULLIF(btrim(p_provider), '') IS NULL
    OR NULLIF(btrim(p_external_event_id), '') IS NULL
    OR NULLIF(btrim(p_external_subscription_id), '') IS NULL
    OR NULLIF(btrim(p_external_invoice_id), '') IS NULL THEN
    RAISE EXCEPTION 'billing_required_provider_event_subscription_or_invoice_id_missing';
  END IF;

  IF p_amount_paid < 0 THEN
    RAISE EXCEPTION 'billing_invoice_amount_must_be_nonnegative';
  END IF;

  SELECT subscription.id, subscription.customer_id
  INTO v_subscription_id, v_customer_id
  FROM billing.subscriptions AS subscription
  INNER JOIN billing.customers AS customer
    ON customer.id = subscription.customer_id
  WHERE subscription.provider = p_provider
    AND subscription.external_subscription_id = p_external_subscription_id
    AND customer.account_id = p_account_id;

  IF v_subscription_id IS NULL THEN
    RAISE EXCEPTION 'billing_subscription_not_found';
  END IF;

  INSERT INTO billing.events (
    customer_id,
    event_type,
    provider,
    external_event_id,
    payload,
    processed_at
  )
  VALUES (
    v_customer_id,
    'invoice_paid',
    p_provider,
    p_external_event_id,
    COALESCE(p_payload, '{}'::jsonb),
    now()
  )
  ON CONFLICT (provider, external_event_id) DO NOTHING;

  IF NOT FOUND THEN
    RETURN 'duplicate';
  END IF;

  INSERT INTO billing.invoices (
    customer_id,
    subscription_id,
    provider,
    status,
    currency,
    total,
    amount_paid,
    period_start,
    period_end,
    paid_at,
    external_invoice_id,
    hosted_url,
    pdf_url
  )
  VALUES (
    v_customer_id,
    v_subscription_id,
    p_provider,
    'paid',
    p_currency,
    p_amount_paid,
    p_amount_paid,
    p_period_start,
    p_period_end,
    p_paid_at,
    p_external_invoice_id,
    p_hosted_url,
    p_pdf_url
  )
  ON CONFLICT (provider, external_invoice_id)
    WHERE external_invoice_id IS NOT NULL
  DO UPDATE
  SET subscription_id = EXCLUDED.subscription_id,
      status = EXCLUDED.status,
      currency = EXCLUDED.currency,
      total = EXCLUDED.total,
      amount_paid = EXCLUDED.amount_paid,
      period_start = EXCLUDED.period_start,
      period_end = EXCLUDED.period_end,
      paid_at = EXCLUDED.paid_at,
      hosted_url = EXCLUDED.hosted_url,
      pdf_url = EXCLUDED.pdf_url
  WHERE billing.invoices.customer_id = EXCLUDED.customer_id
    AND (billing.invoices.subscription_id IS NULL
      OR billing.invoices.subscription_id = EXCLUDED.subscription_id)
  RETURNING id INTO v_invoice_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'billing_invoice_identity_conflict' USING ERRCODE = 'P4B01';
  END IF;

  INSERT INTO billing.payment_attempts (
    provider,
    subscription_id,
    invoice_id,
    external_payment_id,
    external_invoice_id,
    status,
    amount,
    currency,
    attempted_at,
    metadata
  )
  VALUES (
    p_provider,
    v_subscription_id,
    v_invoice_id,
    NULLIF(btrim(p_external_payment_id), ''),
    p_external_invoice_id,
    'paid',
    p_amount_paid,
    p_currency,
    p_paid_at,
    COALESCE(p_payload, '{}'::jsonb)
  )
  ON CONFLICT (provider, external_payment_id)
    WHERE external_payment_id IS NOT NULL
  DO UPDATE
  SET invoice_id = EXCLUDED.invoice_id,
      external_invoice_id = EXCLUDED.external_invoice_id,
      status = EXCLUDED.status,
      amount = EXCLUDED.amount,
      currency = EXCLUDED.currency,
      attempted_at = EXCLUDED.attempted_at,
      metadata = EXCLUDED.metadata
  WHERE billing.payment_attempts.subscription_id = EXCLUDED.subscription_id
    AND (billing.payment_attempts.invoice_id IS NULL
      OR EXCLUDED.invoice_id IS NULL
      OR billing.payment_attempts.invoice_id = EXCLUDED.invoice_id)
    AND (billing.payment_attempts.external_invoice_id IS NULL
      OR EXCLUDED.external_invoice_id IS NULL
      OR billing.payment_attempts.external_invoice_id = EXCLUDED.external_invoice_id);

  IF NOT FOUND THEN
    RAISE EXCEPTION 'billing_payment_identity_conflict' USING ERRCODE = 'P4B01';
  END IF;

  UPDATE billing.subscriptions AS subscription
  SET current_period_start = CASE
        WHEN p_period_start IS NOT NULL
          AND p_period_end IS NOT NULL
          AND p_period_end > p_period_start
          AND (
            subscription.current_period_end IS NULL
            OR p_period_end > subscription.current_period_end
          )
          THEN p_period_start
        ELSE subscription.current_period_start
      END,
      current_period_end = CASE
        WHEN p_period_start IS NOT NULL
          AND p_period_end IS NOT NULL
          AND p_period_end > p_period_start
          AND (
            subscription.current_period_end IS NULL
            OR p_period_end > subscription.current_period_end
          )
          THEN p_period_end
        ELSE subscription.current_period_end
      END
  WHERE subscription.id = v_subscription_id;

  RETURN 'applied';
END;
$$;

CREATE OR REPLACE FUNCTION public.apply_invoice_payment_failed(
  p_provider text,
  p_external_event_id text,
  p_account_id uuid,
  p_external_subscription_id text,
  p_external_invoice_id text,
  p_external_payment_id text,
  p_status text,
  p_amount integer,
  p_currency char(3),
  p_attempted_at timestamptz,
  p_failure_code text,
  p_failure_message text,
  p_payload jsonb
)
RETURNS text
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_customer_id uuid;
  v_subscription_id uuid;
  v_invoice_id uuid;
  v_invoice_customer_id uuid;
  v_invoice_subscription_id uuid;
BEGIN
  IF p_status <> 'failed' THEN RAISE EXCEPTION 'billing_invalid_payment_attempt_status'; END IF;
  SELECT subscription.id, subscription.customer_id
  INTO v_subscription_id, v_customer_id
  FROM billing.subscriptions AS subscription
  INNER JOIN billing.customers AS customer ON customer.id = subscription.customer_id
  WHERE subscription.provider = p_provider
    AND subscription.external_subscription_id = p_external_subscription_id
    AND customer.account_id = p_account_id;
  IF v_subscription_id IS NULL THEN RAISE EXCEPTION 'billing_subscription_not_found'; END IF;

  IF NOT billing.reserve_provider_event(
    v_customer_id, 'invoice_payment_failed', p_provider, p_external_event_id, p_payload
  ) THEN RETURN 'duplicate'; END IF;

  SELECT id, customer_id, subscription_id INTO v_invoice_id, v_invoice_customer_id, v_invoice_subscription_id
  FROM billing.invoices
  WHERE provider = p_provider AND external_invoice_id = p_external_invoice_id;

  IF FOUND AND (v_invoice_customer_id <> v_customer_id
    OR (v_invoice_subscription_id IS NOT NULL AND v_invoice_subscription_id <> v_subscription_id)) THEN
    RAISE EXCEPTION 'billing_invoice_identity_conflict' USING ERRCODE = 'P4B01';
  END IF;

  INSERT INTO billing.payment_attempts (
    provider, subscription_id, invoice_id, external_payment_id, external_invoice_id,
    status, amount, currency, failure_code, failure_message, attempted_at, metadata
  ) VALUES (
    p_provider, v_subscription_id, v_invoice_id, NULLIF(btrim(p_external_payment_id), ''),
    p_external_invoice_id, 'failed', p_amount, p_currency, p_failure_code,
    p_failure_message, p_attempted_at, COALESCE(p_payload, '{}'::jsonb)
  ) ON CONFLICT (provider, external_payment_id)
    WHERE external_payment_id IS NOT NULL
  DO UPDATE SET status = EXCLUDED.status, amount = EXCLUDED.amount,
    currency = EXCLUDED.currency, failure_code = EXCLUDED.failure_code,
    failure_message = EXCLUDED.failure_message, attempted_at = EXCLUDED.attempted_at,
    metadata = EXCLUDED.metadata
  WHERE billing.payment_attempts.subscription_id = EXCLUDED.subscription_id
    AND (billing.payment_attempts.invoice_id IS NULL
      OR EXCLUDED.invoice_id IS NULL
      OR billing.payment_attempts.invoice_id = EXCLUDED.invoice_id)
    AND (billing.payment_attempts.external_invoice_id IS NULL
      OR EXCLUDED.external_invoice_id IS NULL
      OR billing.payment_attempts.external_invoice_id = EXCLUDED.external_invoice_id);

  IF NOT FOUND THEN
    RAISE EXCEPTION 'billing_payment_identity_conflict' USING ERRCODE = 'P4B01';
  END IF;
  RETURN 'applied';
END;
$$;

CREATE OR REPLACE FUNCTION public.apply_payment_recovered(
  p_provider text,
  p_external_event_id text,
  p_account_id uuid,
  p_external_subscription_id text,
  p_external_invoice_id text,
  p_external_payment_id text,
  p_status text,
  p_amount integer,
  p_currency char(3),
  p_recovered_at timestamptz,
  p_payload jsonb
)
RETURNS text
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_customer_id uuid;
  v_subscription_id uuid;
  v_invoice_id uuid;
  v_invoice_customer_id uuid;
  v_invoice_subscription_id uuid;
BEGIN
  IF p_status <> 'recovered' THEN RAISE EXCEPTION 'billing_invalid_payment_attempt_status'; END IF;
  SELECT subscription.id, subscription.customer_id
  INTO v_subscription_id, v_customer_id
  FROM billing.subscriptions AS subscription
  INNER JOIN billing.customers AS customer ON customer.id = subscription.customer_id
  WHERE subscription.provider = p_provider
    AND subscription.external_subscription_id = p_external_subscription_id
    AND customer.account_id = p_account_id;
  IF v_subscription_id IS NULL THEN RAISE EXCEPTION 'billing_subscription_not_found'; END IF;

  IF NOT billing.reserve_provider_event(
    v_customer_id, 'payment_recovered', p_provider, p_external_event_id, p_payload
  ) THEN RETURN 'duplicate'; END IF;

  SELECT id, customer_id, subscription_id INTO v_invoice_id, v_invoice_customer_id, v_invoice_subscription_id
  FROM billing.invoices
  WHERE provider = p_provider AND external_invoice_id = p_external_invoice_id;

  IF FOUND AND (v_invoice_customer_id <> v_customer_id
    OR (v_invoice_subscription_id IS NOT NULL AND v_invoice_subscription_id <> v_subscription_id)) THEN
    RAISE EXCEPTION 'billing_invoice_identity_conflict' USING ERRCODE = 'P4B01';
  END IF;

  INSERT INTO billing.payment_attempts (
    provider, subscription_id, invoice_id, external_payment_id, external_invoice_id,
    status, amount, currency, attempted_at, metadata
  ) VALUES (
    p_provider, v_subscription_id, v_invoice_id, NULLIF(btrim(p_external_payment_id), ''),
    p_external_invoice_id, 'recovered', p_amount, p_currency, p_recovered_at,
    COALESCE(p_payload, '{}'::jsonb)
  ) ON CONFLICT (provider, external_payment_id)
    WHERE external_payment_id IS NOT NULL
  DO UPDATE SET status = EXCLUDED.status, amount = EXCLUDED.amount,
    currency = EXCLUDED.currency, attempted_at = EXCLUDED.attempted_at,
    metadata = EXCLUDED.metadata
  WHERE billing.payment_attempts.subscription_id = EXCLUDED.subscription_id
    AND (billing.payment_attempts.invoice_id IS NULL
      OR EXCLUDED.invoice_id IS NULL
      OR billing.payment_attempts.invoice_id = EXCLUDED.invoice_id)
    AND (billing.payment_attempts.external_invoice_id IS NULL
      OR EXCLUDED.external_invoice_id IS NULL
      OR billing.payment_attempts.external_invoice_id = EXCLUDED.external_invoice_id);

  IF NOT FOUND THEN
    RAISE EXCEPTION 'billing_payment_identity_conflict' USING ERRCODE = 'P4B01';
  END IF;
  RETURN 'applied';
END;
$$;
