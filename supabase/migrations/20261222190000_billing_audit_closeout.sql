-- Closes the subscription audit: late notices, abandoned checkouts, one definition of the
-- current plan, and functions nobody calls.

-- 1. Late or simultaneous notices never revive or demote a subscription.
CREATE OR REPLACE FUNCTION public.apply_subscription_updated(
  p_provider text,
  p_external_event_id text,
  p_account_id uuid,
  p_external_subscription_id text,
  p_plan_id uuid,
  p_status billing.subscription_status,
  p_current_period_start timestamptz,
  p_current_period_end timestamptz,
  p_cancel_at_period_end boolean,
  p_external_customer_id text,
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
  v_subscription_account_id uuid;
BEGIN
  SELECT subscription.id, subscription.customer_id, customer.account_id
  INTO v_subscription_id, v_customer_id, v_subscription_account_id
  FROM billing.subscriptions AS subscription
  INNER JOIN billing.customers AS customer ON customer.id = subscription.customer_id
  WHERE subscription.provider = p_provider
    AND subscription.external_subscription_id = p_external_subscription_id;

  IF v_subscription_id IS NULL THEN
    RAISE EXCEPTION 'billing_subscription_not_found';
  END IF;
  IF v_subscription_account_id IS DISTINCT FROM p_account_id THEN
    RAISE EXCEPTION 'billing_subscription_identity_conflict' USING ERRCODE = 'P4B01';
  END IF;

  IF NOT billing.reserve_provider_event(
    v_customer_id,
    'subscription_updated',
    p_provider,
    p_external_event_id,
    p_payload
  ) THEN
    RETURN 'duplicate';
  END IF;

  UPDATE billing.subscriptions AS subscription
  SET plan_id = COALESCE(p_plan_id, plan_id),
      -- Notices can arrive late or together: a canceled subscription never comes back,
      -- and a pending notice never undoes an authorization.
      status = CASE
        WHEN subscription.status = 'canceled' THEN subscription.status
        WHEN p_status = 'incomplete' THEN subscription.status
        ELSE p_status
      END,
      canceled_at = CASE
        WHEN p_status = 'canceled' THEN COALESCE(subscription.canceled_at, now())
        ELSE subscription.canceled_at
      END,
      current_period_start = CASE
        WHEN p_current_period_start IS NOT NULL
          AND p_current_period_end IS NOT NULL
          AND p_current_period_end > p_current_period_start
          AND (
            subscription.current_period_end IS NULL
            OR p_current_period_end > subscription.current_period_end
          )
          THEN p_current_period_start
        ELSE subscription.current_period_start
      END,
      current_period_end = CASE
        WHEN p_current_period_start IS NOT NULL
          AND p_current_period_end IS NOT NULL
          AND p_current_period_end > p_current_period_start
          AND (
            subscription.current_period_end IS NULL
            OR p_current_period_end > subscription.current_period_end
          )
          THEN p_current_period_end
        ELSE subscription.current_period_end
      END,
      cancel_at_period_end = p_cancel_at_period_end
  WHERE subscription.id = v_subscription_id;

  UPDATE billing.customers
  SET external_id = COALESCE(NULLIF(btrim(p_external_customer_id), ''), external_id)
  WHERE id = v_customer_id;

  RETURN 'applied';
END;
$$;

CREATE OR REPLACE FUNCTION public.apply_subscription_canceled(
  p_provider text,
  p_external_event_id text,
  p_account_id uuid,
  p_external_subscription_id text,
  p_canceled_at timestamptz,
  p_access_until timestamptz,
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
  v_subscription_account_id uuid;
BEGIN
  SELECT subscription.id, subscription.customer_id, customer.account_id
  INTO v_subscription_id, v_customer_id, v_subscription_account_id
  FROM billing.subscriptions AS subscription
  INNER JOIN billing.customers AS customer ON customer.id = subscription.customer_id
  WHERE subscription.provider = p_provider
    AND subscription.external_subscription_id = p_external_subscription_id;

  IF v_subscription_id IS NULL THEN
    RAISE EXCEPTION 'billing_subscription_not_found';
  END IF;
  IF v_subscription_account_id IS DISTINCT FROM p_account_id THEN
    RAISE EXCEPTION 'billing_subscription_identity_conflict' USING ERRCODE = 'P4B01';
  END IF;

  IF NOT billing.reserve_provider_event(
    v_customer_id,
    'subscription_canceled',
    p_provider,
    p_external_event_id,
    p_payload
  ) THEN
    RETURN 'duplicate';
  END IF;

  UPDATE billing.subscriptions AS subscription
  SET status = 'canceled',
      canceled_at = COALESCE(p_canceled_at, subscription.canceled_at, now()),
      current_period_end = CASE
        WHEN p_access_until IS NOT NULL
          AND (
            subscription.current_period_end IS NULL
            OR p_access_until > subscription.current_period_end
          )
          THEN p_access_until
        ELSE subscription.current_period_end
      END,
      cancel_at_period_end = false
  WHERE subscription.id = v_subscription_id;

  RETURN 'applied';
END;
$$;

-- 2. Permissions and summaries follow the active subscription, not a newer canceled one.
CREATE OR REPLACE FUNCTION "private"."get_account_plan_row"("p_account_id" "uuid") RETURNS TABLE("features" "jsonb", "limits" "jsonb", "slug" "text")
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
BEGIN
  RETURN QUERY
  SELECT COALESCE(p.features, '{}'::jsonb), COALESCE(p.limits, '{}'::jsonb), p.slug
  FROM billing.subscriptions s
  JOIN billing.customers c ON c.id = s.customer_id
  JOIN billing.plans p ON p.id = s.plan_id
  WHERE c.account_id = p_account_id
    AND (
      s.status IN ('active', 'trialing')
      OR (
        s.status = 'canceled'
        AND s.current_period_end IS NOT NULL
        AND s.current_period_end > now()
      )
    )
  ORDER BY (s.status = 'canceled'), s.created_at DESC
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN QUERY
    SELECT COALESCE(p.features, '{}'::jsonb), COALESCE(p.limits, '{}'::jsonb), p.slug
    FROM billing.plans p
    WHERE p.slug = 'free'
    ORDER BY p."interval"
    LIMIT 1;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION "public"."get_account_subscription"("p_account_id" "uuid") RETURNS TABLE("plan_name" "text", "plan_slug" "text", "status" "billing"."subscription_status", "current_period_end" timestamp with time zone, "cancel_at_period_end" boolean, "features" "jsonb")
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
BEGIN
  IF NOT private.user_is_member(p_account_id, (SELECT auth.uid())) THEN
    RAISE EXCEPTION 'unauthorized';
  END IF;

  RETURN QUERY
    SELECT p.name, p.slug, s.status, s.current_period_end, s.cancel_at_period_end, p.features
    FROM billing.subscriptions s
    JOIN billing.customers c ON c.id = s.customer_id
    JOIN billing.plans p ON p.id = s.plan_id
    WHERE c.account_id = p_account_id
      AND (
        s.status IN ('active', 'trialing')
        OR (
          s.status = 'canceled'
          AND s.current_period_end IS NOT NULL
          AND s.current_period_end > now()
        )
      )
    ORDER BY (s.status = 'canceled'), s.created_at DESC
    LIMIT 1;
END;
$$;

CREATE OR REPLACE FUNCTION "public"."get_billing_payment_health"("p_account_id" "uuid") RETURNS TABLE("state" "text", "last_attempt_at" timestamp with time zone, "last_failure_code" "text")
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
BEGIN
  PERFORM private.assert_account_admin(p_account_id);

  RETURN QUERY
  WITH current_subscription AS (
    SELECT subscription.id, subscription.provider
    FROM billing.subscriptions AS subscription
    INNER JOIN billing.customers AS customer ON customer.id = subscription.customer_id
    WHERE customer.account_id = p_account_id
      AND customer.provider = 'mercadopago'
      AND subscription.provider = 'mercadopago'
      -- The same subscription that get_billing_overview() shows.
      AND (
        subscription.status IN ('active', 'trialing', 'past_due', 'paused')
        OR (subscription.status = 'canceled' AND subscription.current_period_end > now())
      )
    ORDER BY CASE
               WHEN subscription.status IN ('active', 'trialing') THEN 0
               WHEN subscription.status IN ('past_due', 'paused') THEN 1
               ELSE 2
             END,
             subscription.created_at DESC,
             subscription.updated_at DESC,
             subscription.id DESC
    LIMIT 1
  ),
  latest_attempt AS (
    SELECT attempt.status, attempt.attempted_at, attempt.failure_code
    FROM billing.payment_attempts AS attempt
    INNER JOIN current_subscription AS subscription
      ON subscription.id = attempt.subscription_id
     AND subscription.provider = attempt.provider
    ORDER BY attempt.attempted_at DESC,
             CASE
               WHEN attempt.status IN ('paid', 'recovered') THEN 1
               ELSE 0
             END DESC,
             attempt.created_at DESC,
             attempt.id DESC
    LIMIT 1
  )
  SELECT
    CASE latest_attempt.status
      WHEN 'failed' THEN 'attention_required'::text
      WHEN 'paid' THEN 'healthy'::text
      WHEN 'recovered' THEN 'healthy'::text
      ELSE 'unknown'::text
    END,
    latest_attempt.attempted_at,
    CASE
      WHEN latest_attempt.status = 'failed'
        THEN left(NULLIF(btrim(latest_attempt.failure_code), ''), 100)
      ELSE NULL::text
    END
  FROM (VALUES (true)) AS singleton(present)
  LEFT JOIN latest_attempt ON singleton.present;
END;
$$;

-- 3. An abandoned or unanswered checkout no longer blocks the account forever.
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
  -- A creation given up as never confirmed can still be linked by a late notice.
  IF v_intent.status NOT IN ('reserved', 'pending', 'needs_review')
    AND NOT (
      v_intent.status = 'canceled'
      AND v_intent.external_subscription_id IS NULL
      AND v_intent.failure_code IS NOT DISTINCT FROM 'creation_never_confirmed'
    ) THEN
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
        WHEN v_subscription_status IN ('canceled', 'unpaid') OR v_intent.status = 'canceled' THEN 'canceled'
        ELSE 'pending'
      END
  WHERE id = p_intent_id;

  RETURN 'attached';
END;
$$;

DROP FUNCTION public.reserve_billing_checkout(uuid, uuid, text);
CREATE OR REPLACE FUNCTION public.reserve_billing_checkout(
  p_account_id uuid, p_plan_id uuid, p_provider text
) RETURNS TABLE(action text, intent_id uuid, url text, external_subscription_id text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_intent billing.checkout_intents%ROWTYPE;
  v_provider text := NULLIF(btrim(p_provider), '');
  -- Mercado Pago cancels pending subscriptions after three months.
  v_resume_window CONSTANT interval := interval '30 days';
  v_unknown_outcome_window CONSTANT interval := interval '30 minutes';
BEGIN
  IF v_provider IS NULL THEN RAISE EXCEPTION 'billing_provider_missing'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.accounts WHERE id = p_account_id) THEN
    RAISE EXCEPTION 'billing_account_not_found';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM billing.plans WHERE id = p_plan_id AND is_active) THEN
    RAISE EXCEPTION 'billing_plan_not_found';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_account_id::text || ':' || v_provider, 0));
  -- A paused subscription grants no access but can resume charging.
  IF EXISTS (
    SELECT 1
    FROM billing.subscriptions AS subscription
    INNER JOIN billing.customers AS customer ON customer.id = subscription.customer_id
    INNER JOIN billing.plans AS plan ON plan.id = subscription.plan_id
    WHERE customer.account_id = p_account_id
      AND plan.slug <> 'free'
      AND subscription.status IN ('active', 'trialing', 'past_due', 'paused')
  ) THEN
    RAISE EXCEPTION 'active_paid_subscription_exists';
  END IF;
  SELECT * INTO v_intent FROM billing.checkout_intents AS intent
  WHERE intent.account_id = p_account_id AND intent.provider = v_provider
    AND intent.status IN ('reserved', 'pending', 'needs_review')
  ORDER BY intent.created_at DESC LIMIT 1 FOR UPDATE;
  IF FOUND THEN
    IF v_intent.external_subscription_id IS NOT NULL THEN
      IF v_intent.plan_id = p_plan_id AND v_intent.status = 'pending'
        AND v_intent.checkout_url IS NOT NULL
        AND v_intent.created_at > now() - v_resume_window THEN
        RETURN QUERY SELECT 'resume'::text, v_intent.id, v_intent.checkout_url,
          v_intent.external_subscription_id;
      ELSE
        -- The caller must cancel this unpaid subscription before reserving again.
        RETURN QUERY SELECT 'replace'::text, v_intent.id, NULL::text,
          v_intent.external_subscription_id;
      END IF;
      RETURN;
    END IF;
    IF v_intent.status = 'reserved' AND v_intent.lease_expires_at > now() THEN
      RETURN QUERY SELECT 'processing'::text, v_intent.id, NULL::text, NULL::text;
      RETURN;
    END IF;
    IF v_intent.created_at > now() - v_unknown_outcome_window THEN
      UPDATE billing.checkout_intents AS intent
      SET status = 'needs_review', lease_expires_at = NULL,
        failure_code = 'creation_lease_expired'
      WHERE intent.id = v_intent.id AND intent.status = 'reserved';
      RETURN QUERY SELECT 'needs_review'::text, v_intent.id, NULL::text, NULL::text;
      RETURN;
    END IF;
    -- Nobody received its payment page, so it can never charge.
    UPDATE billing.checkout_intents AS intent
    SET status = 'canceled', lease_expires_at = NULL, failure_code = 'creation_never_confirmed'
    WHERE intent.id = v_intent.id;
  END IF;
  INSERT INTO billing.checkout_intents (
    account_id, plan_id, provider, status, lease_expires_at
  ) VALUES (
    p_account_id, p_plan_id, v_provider, 'reserved', now() + interval '2 minutes'
  ) RETURNING * INTO v_intent;
  RETURN QUERY SELECT 'create'::text, v_intent.id, NULL::text, NULL::text;
END;
$$;

COMMENT ON FUNCTION public.reserve_billing_checkout(uuid, uuid, text) IS
  'Service-only atomic claim. Actions: create, resume, processing, needs_review (unknown outcome, retried after 30 minutes) and replace (the caller must cancel external_subscription_id at the provider first).';
REVOKE ALL ON FUNCTION public.reserve_billing_checkout(uuid, uuid, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_billing_checkout(uuid, uuid, text) TO service_role;

-- 4. Functions without callers, and a trigger function API roles could execute.
DROP FUNCTION public.get_plan_provider_id(text, billing.plan_interval, text);
DROP FUNCTION public.get_account_id_by_external_subscription(text);
REVOKE ALL ON FUNCTION billing.assert_provider_price_matches_plan() FROM PUBLIC, anon, authenticated;
