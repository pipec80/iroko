-- Billing checkout observability.
-- 1. Exactly-once activation marker: Mercado Pago confirms a checkout through
--    subscription_updated or invoice_paid, never subscription_created, and
--    either may arrive first, twice or again on renewal.
-- 2. Bounded read of checkouts still pending after five minutes.
-- 3. `checkout_watch` worker mode. This migration does NOT schedule it.
BEGIN;

ALTER TABLE billing.checkout_intents ADD COLUMN activation_reported_at timestamptz;

COMMENT ON COLUMN billing.checkout_intents.activation_reported_at IS
  'When the activation was claimed for analytics. Set once by public.claim_billing_activation_report().';

-- Checkouts confirmed before this marker must not be reported on their next
-- renewal. Operator-resolved rows are immutable and are excluded by the claim.
UPDATE billing.checkout_intents
SET activation_reported_at = updated_at
WHERE status = 'confirmed' AND resolved_at IS NULL;

CREATE OR REPLACE FUNCTION public.claim_billing_activation_report(
  p_provider text,
  p_external_subscription_id text
)
RETURNS TABLE(account_id uuid, plan_slug text, plan_interval text)
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
  UPDATE billing.checkout_intents AS intent
  SET activation_reported_at = now()
  FROM billing.plans AS plan
  WHERE plan.id = intent.plan_id
    AND intent.provider = p_provider
    AND intent.external_subscription_id = p_external_subscription_id
    AND intent.status = 'confirmed'
    AND intent.resolved_at IS NULL
    AND intent.activation_reported_at IS NULL
  RETURNING intent.account_id, plan.slug, plan."interval"::text;
$$;

COMMENT ON FUNCTION public.claim_billing_activation_report(text, text) IS
  'Atomically claims the activation report of a confirmed checkout. Returns one row exactly once per checkout. SECURITY DEFINER, service_role only.';

CREATE OR REPLACE FUNCTION public.get_stalled_billing_checkouts(p_batch_size integer)
RETURNS TABLE(
  intent_id uuid,
  account_id uuid,
  provider text,
  external_subscription_id text,
  created_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF p_batch_size IS NULL OR p_batch_size NOT BETWEEN 1 AND 20 THEN
    RAISE EXCEPTION 'billing_stalled_checkouts_batch_invalid';
  END IF;
  -- Newest first: abandoned checkouts must not crowd out a fresh incident.
  RETURN QUERY
  SELECT intent.id, intent.account_id, intent.provider,
         intent.external_subscription_id, intent.created_at
  FROM billing.checkout_intents AS intent
  WHERE intent.status = 'pending'
    AND intent.external_subscription_id IS NOT NULL
    AND intent.created_at <= now() - interval '5 minutes'
    AND intent.created_at > now() - interval '24 hours'
  ORDER BY intent.created_at DESC, intent.id
  LIMIT p_batch_size;
END;
$$;

COMMENT ON FUNCTION public.get_stalled_billing_checkouts(integer) IS
  'Checkouts still pending between 5 minutes and 24 hours after creation, for the checkout_watch worker mode. SECURITY DEFINER, service_role only.';

ALTER TABLE private.billing_worker_health DROP CONSTRAINT billing_worker_health_mode_check;
ALTER TABLE private.billing_worker_health ADD CONSTRAINT billing_worker_health_mode_check
  CHECK (mode IN ('recovery','reconciliation','checkout_watch'));

CREATE OR REPLACE FUNCTION public.record_billing_worker_result(
  p_mode text,p_request_id text,p_status_code integer,p_summary jsonb
) RETURNS text LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF p_mode NOT IN ('recovery','reconciliation','checkout_watch') OR p_status_code NOT BETWEEN 100 AND 599
    OR jsonb_typeof(COALESCE(p_summary,'{}'::jsonb))<>'object' THEN RAISE EXCEPTION 'billing_worker_result_invalid'; END IF;
  INSERT INTO private.billing_worker_health(mode,request_id,last_invoked_at,last_completed_at,last_status_code,last_summary)
  VALUES(p_mode,left(p_request_id,100),now(),now(),p_status_code,COALESCE(p_summary,'{}'::jsonb))
  ON CONFLICT(mode) DO UPDATE SET request_id=EXCLUDED.request_id,last_invoked_at=EXCLUDED.last_invoked_at,
    last_completed_at=EXCLUDED.last_completed_at,last_status_code=EXCLUDED.last_status_code,
    last_summary=EXCLUDED.last_summary,updated_at=now();
  RETURN 'recorded';
END;
$$;

CREATE OR REPLACE FUNCTION private.invoke_billing_worker(p_mode text)
RETURNS bigint LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_url text; v_secret text; v_request_id bigint;
BEGIN
  IF p_mode NOT IN ('recovery','reconciliation','checkout_watch') THEN RAISE EXCEPTION 'billing_worker_mode_invalid'; END IF;
  SELECT decrypted_secret INTO v_url FROM vault.decrypted_secrets WHERE name='billing_worker_url';
  SELECT decrypted_secret INTO v_secret FROM vault.decrypted_secrets WHERE name='billing_reconciliation_secret';
  IF v_url IS NULL OR v_secret IS NULL THEN RAISE EXCEPTION 'billing_worker_vault_not_configured'; END IF;
  SELECT net.http_post(url=>rtrim(v_url,'/')||'/api/internal/billing/worker',
    headers=>jsonb_build_object('Content-Type','application/json','X-Billing-Worker-Secret',v_secret),
    body=>jsonb_build_object('mode',p_mode),timeout_milliseconds=>45000) INTO v_request_id;
  INSERT INTO private.billing_worker_health(mode,last_invoked_at,last_net_request_id)
  VALUES(p_mode,now(),v_request_id) ON CONFLICT(mode) DO UPDATE SET last_invoked_at=now(),
    last_net_request_id=EXCLUDED.last_net_request_id,updated_at=now();
  RETURN v_request_id;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_billing_activation_report(text,text) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.get_stalled_billing_checkouts(integer) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.record_billing_worker_result(text,text,integer,jsonb) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION private.invoke_billing_worker(text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.claim_billing_activation_report(text,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.get_stalled_billing_checkouts(integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.record_billing_worker_result(text,text,integer,jsonb) TO service_role;

COMMIT;
