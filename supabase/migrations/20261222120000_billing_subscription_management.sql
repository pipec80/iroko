-- Subscription management:
--   1. A paused subscription stays visible and blocks a second checkout. It grants
--      no access, but the provider can resume charging it.
--   2. A plan change keeps the same provider subscription and starts with the first
--      paid charge at the new price.
--   3. Claims are kept as financial anomalies for manual review.
-- New columns come last, so an application version that ignores them keeps working.

ALTER TABLE billing.subscriptions
  ADD COLUMN pending_plan_id uuid,
  ADD COLUMN pending_plan_amount integer,
  ADD COLUMN pending_plan_requested_at timestamptz,
  ADD CONSTRAINT subscriptions_pending_plan_complete CHECK (
    (pending_plan_id IS NULL) = (pending_plan_amount IS NULL)
    AND (pending_plan_id IS NULL) = (pending_plan_requested_at IS NULL)
    AND (pending_plan_amount IS NULL OR pending_plan_amount > 0)
  );
ALTER TABLE billing.subscriptions
  ADD CONSTRAINT subscriptions_pending_plan_id_fkey
  FOREIGN KEY (pending_plan_id) REFERENCES billing.plans(id);
CREATE INDEX idx_subscriptions_pending_plan
  ON billing.subscriptions (pending_plan_id) WHERE pending_plan_id IS NOT NULL;
COMMENT ON COLUMN billing.subscriptions.pending_plan_id IS
  'Plan que empieza con el primer cobro pagado al nuevo precio; NULL si no hay cambio programado.';
COMMENT ON COLUMN billing.subscriptions.pending_plan_amount IS
  'Precio del plan programado, en la unidad mínima de la moneda; identifica el cobro que lo aplica.';
COMMENT ON COLUMN billing.subscriptions.pending_plan_requested_at IS
  'Momento en que se pidió el cambio; los pagos anteriores no lo aplican.';

-- A plan change starts with the first paid charge at the new price, never when it
-- is requested, so no plan is granted for a month paid at another price.
CREATE OR REPLACE FUNCTION private.apply_billing_pending_plan()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  UPDATE billing.subscriptions
  SET plan_id = pending_plan_id,
      pending_plan_id = NULL,
      pending_plan_amount = NULL,
      pending_plan_requested_at = NULL
  WHERE id = NEW.subscription_id
    AND pending_plan_id IS NOT NULL
    AND pending_plan_amount = NEW.amount_paid
    AND NEW.paid_at >= pending_plan_requested_at;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.apply_billing_pending_plan() FROM PUBLIC;

CREATE TRIGGER apply_billing_pending_plan
  AFTER INSERT OR UPDATE OF status, amount_paid, paid_at ON billing.invoices
  FOR EACH ROW
  WHEN (NEW.status = 'paid' AND NEW.subscription_id IS NOT NULL)
  EXECUTE FUNCTION private.apply_billing_pending_plan();

-- Schedules (or, with a null plan, undoes) the plan that starts with the next charge.
CREATE OR REPLACE FUNCTION public.set_billing_pending_plan(
  p_account_id uuid, p_provider text, p_external_subscription_id text,
  p_plan_id uuid DEFAULT NULL, p_amount integer DEFAULT NULL
) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_subscription billing.subscriptions%ROWTYPE;
BEGIN
  SELECT subscription.* INTO v_subscription
  FROM billing.subscriptions AS subscription
  INNER JOIN billing.customers AS customer ON customer.id = subscription.customer_id
  WHERE customer.account_id = p_account_id
    AND subscription.provider = p_provider
    AND subscription.external_subscription_id = p_external_subscription_id
  FOR UPDATE OF subscription;
  IF NOT FOUND THEN RAISE EXCEPTION 'billing_subscription_not_found'; END IF;

  IF p_plan_id IS NULL THEN
    UPDATE billing.subscriptions
    SET pending_plan_id = NULL, pending_plan_amount = NULL, pending_plan_requested_at = NULL
    WHERE id = v_subscription.id;
    RETURN 'cleared';
  END IF;

  IF v_subscription.status <> 'active' THEN
    RAISE EXCEPTION 'billing_subscription_not_active';
  END IF;
  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'billing_pending_plan_amount_invalid';
  END IF;
  IF p_plan_id = v_subscription.plan_id THEN RAISE EXCEPTION 'billing_plan_unchanged'; END IF;
  IF NOT EXISTS (SELECT 1 FROM billing.plans WHERE id = p_plan_id AND is_active) THEN
    RAISE EXCEPTION 'billing_plan_not_found';
  END IF;
  -- The provider already charges the scheduled price: replacing it here could keep
  -- a plan that is no longer being paid. It must be undone first.
  IF v_subscription.pending_plan_id IS NOT NULL THEN
    IF v_subscription.pending_plan_id = p_plan_id AND v_subscription.pending_plan_amount = p_amount THEN
      RETURN 'scheduled';
    END IF;
    RAISE EXCEPTION 'billing_plan_change_pending';
  END IF;

  UPDATE billing.subscriptions
  SET pending_plan_id = p_plan_id, pending_plan_amount = p_amount, pending_plan_requested_at = now()
  WHERE id = v_subscription.id;
  RETURN 'scheduled';
END;
$$;
COMMENT ON FUNCTION public.set_billing_pending_plan(uuid, text, text, uuid, integer) IS
  'Service-only. Stores the plan and price that start with the next paid charge; private.apply_billing_pending_plan() applies them. A null plan undoes the change.';
REVOKE ALL ON FUNCTION public.set_billing_pending_plan(uuid, text, text, uuid, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_billing_pending_plan(uuid, text, text, uuid, integer) TO service_role;

ALTER TABLE billing.financial_anomalies
  DROP CONSTRAINT financial_anomalies_anomaly_type_check,
  ADD CONSTRAINT financial_anomalies_anomaly_type_check CHECK (
    anomaly_type IN ('refund','partial_refund','chargeback','mediation','status_divergence','unresolved_payment','claim')
  );

CREATE OR REPLACE FUNCTION public.upsert_billing_financial_anomaly(
  p_provider text, p_anomaly_type text, p_external_resource_id text,
  p_observed_status text DEFAULT NULL, p_account_id uuid DEFAULT NULL,
  p_subscription_id uuid DEFAULT NULL, p_original_amount integer DEFAULT NULL,
  p_affected_amount integer DEFAULT NULL, p_currency text DEFAULT NULL
) RETURNS uuid LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_id uuid;
BEGIN
  IF p_anomaly_type NOT IN ('refund','partial_refund','chargeback','mediation','status_divergence','unresolved_payment','claim')
    OR NULLIF(btrim(p_provider),'') IS NULL OR NULLIF(btrim(p_external_resource_id),'') IS NULL
    OR p_original_amount < 0 OR p_affected_amount < 0
    OR (p_original_amount IS NOT NULL AND p_affected_amount IS NOT NULL AND p_affected_amount > p_original_amount)
    OR (p_currency IS NOT NULL AND p_currency !~ '^[A-Z]{3}$')
    THEN RAISE EXCEPTION 'billing_financial_anomaly_invalid'; END IF;
  INSERT INTO billing.financial_anomalies(
    provider,anomaly_type,external_resource_id,observed_status,account_id,subscription_id,
    original_amount,affected_amount,currency
  ) VALUES(
    btrim(p_provider),p_anomaly_type,btrim(p_external_resource_id),left(p_observed_status,100),
    p_account_id,p_subscription_id,p_original_amount,p_affected_amount,p_currency
  )
  ON CONFLICT(provider,anomaly_type,external_resource_id) WHERE status='open' DO UPDATE SET
    last_seen_at=now(), occurrence_count=billing.financial_anomalies.occurrence_count+1,
    observed_status=COALESCE(EXCLUDED.observed_status,billing.financial_anomalies.observed_status),
    account_id=COALESCE(EXCLUDED.account_id,billing.financial_anomalies.account_id),
    subscription_id=COALESCE(EXCLUDED.subscription_id,billing.financial_anomalies.subscription_id),
    original_amount=COALESCE(EXCLUDED.original_amount,billing.financial_anomalies.original_amount),
    affected_amount=COALESCE(EXCLUDED.affected_amount,billing.financial_anomalies.affected_amount),
    currency=COALESCE(EXCLUDED.currency,billing.financial_anomalies.currency)
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.reserve_billing_checkout(
  p_account_id uuid, p_plan_id uuid, p_provider text
) RETURNS TABLE(action text, intent_id uuid, url text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_intent billing.checkout_intents%ROWTYPE;
  v_provider text := NULLIF(btrim(p_provider), '');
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
  SELECT * INTO v_intent FROM billing.checkout_intents
  WHERE account_id = p_account_id AND provider = v_provider
    AND status IN ('reserved', 'pending', 'needs_review')
  ORDER BY created_at DESC LIMIT 1 FOR UPDATE;
  IF FOUND THEN
    IF v_intent.plan_id <> p_plan_id THEN
      RETURN QUERY SELECT 'needs_review'::text, v_intent.id, NULL::text;
    ELSIF v_intent.status = 'pending' AND v_intent.checkout_url IS NOT NULL THEN
      RETURN QUERY SELECT 'resume'::text, v_intent.id, v_intent.checkout_url;
    ELSIF v_intent.status = 'reserved' AND v_intent.lease_expires_at IS NOT NULL
      AND v_intent.lease_expires_at > now() THEN
      RETURN QUERY SELECT 'processing'::text, v_intent.id, NULL::text;
    ELSE
      IF v_intent.status = 'reserved' THEN
        UPDATE billing.checkout_intents SET status = 'needs_review', lease_expires_at = NULL,
          failure_code = 'creation_lease_expired' WHERE id = v_intent.id;
      END IF;
      RETURN QUERY SELECT 'needs_review'::text, v_intent.id, NULL::text;
    END IF;
    RETURN;
  END IF;
  INSERT INTO billing.checkout_intents (
    account_id, plan_id, provider, status, lease_expires_at
  ) VALUES (
    p_account_id, p_plan_id, v_provider, 'reserved', now() + interval '2 minutes'
  ) RETURNING * INTO v_intent;
  RETURN QUERY SELECT 'create'::text, v_intent.id, NULL::text;
END;
$$;

-- The result shape changes, so the function is dropped and recreated with the same grants.
DROP FUNCTION public.get_billing_overview(uuid);

CREATE FUNCTION "public"."get_billing_overview"("p_account_id" "uuid") RETURNS TABLE("plan_slug" "text", "plan_name" "text", "plan_interval" "billing"."plan_interval", "status" "billing"."subscription_status", "current_period_end" timestamp with time zone, "cancel_at_period_end" boolean, "trial_end" timestamp with time zone, "provider" "text", "external_subscription_id" "text", "pending_plan_slug" "text", "pending_plan_name" "text")
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
BEGIN
  PERFORM private.assert_account_admin(p_account_id);
  RETURN QUERY
  SELECT p.slug, p.name, p."interval", s.status, s.current_period_end,
         s.cancel_at_period_end, s.trial_end, s.provider, s.external_subscription_id,
         pending.slug, pending.name
  FROM billing.subscriptions s
  JOIN billing.customers c ON c.id = s.customer_id
  JOIN billing.plans p ON p.id = s.plan_id
  LEFT JOIN billing.plans pending ON pending.id = s.pending_plan_id
  WHERE c.account_id = p_account_id
    AND (
      s.status IN ('active', 'trialing', 'past_due', 'paused')
      OR (
        s.status = 'canceled'
        AND s.current_period_end IS NOT NULL
        AND s.current_period_end > now()
      )
    )
  -- Paid access first, then subscriptions that can still charge, then canceled ones.
  ORDER BY
    CASE
      WHEN s.status IN ('active', 'trialing') THEN 0
      WHEN s.status IN ('past_due', 'paused') THEN 1
      ELSE 2
    END,
    s.created_at DESC
  LIMIT 1;
END;
$$;

COMMENT ON FUNCTION "public"."get_billing_overview"("p_account_id" "uuid") IS 'Owner/admin billing summary: provider identity, scheduled plan change, canceled access through a verified future period end, and past_due/paused subscriptions, which grant no access but can still charge.';
REVOKE ALL ON FUNCTION public.get_billing_overview(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_billing_overview(uuid) TO authenticated;
