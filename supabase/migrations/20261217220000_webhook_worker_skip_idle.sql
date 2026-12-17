-- ============================================================================
-- Migration: webhook worker skips idle cron ticks (O2T-04 / H14 option A)
-- ============================================================================
-- The per-minute cron used to POST to the Node worker unconditionally, which
-- produced a 429 every minute with an empty queue. The worker is now woken
-- only when a delivery is eligible: pending, retry due, or an expired lease
-- that claim_webhook_deliveries must recover. Same eligibility as the claim
-- path; served by idx_webhook_deliveries_open plus the lease predicate.
-- Mirror: supabase/schemas/webhooks.sql.

CREATE OR REPLACE FUNCTION private.process_webhook_deliveries()
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_url text;v_secret text;
BEGIN
 IF NOT EXISTS (
   SELECT 1 FROM public.webhook_deliveries d
   WHERE (d.status IN ('pending','failed') AND d.lease_token IS NULL
          AND (d.next_retry_at IS NULL OR d.next_retry_at<=now()))
      OR (d.lease_token IS NOT NULL AND d.lease_expires_at<=now())
 ) THEN RETURN; END IF;
 SELECT decrypted_secret INTO v_url FROM vault.decrypted_secrets WHERE name='webhook_worker_url';
 SELECT decrypted_secret INTO v_secret FROM vault.decrypted_secrets WHERE name='webhook_worker_secret';
 IF v_url IS NULL OR v_secret IS NULL OR v_secret='' THEN RETURN; END IF;
 -- Operator-owned exact route, never an endpoint/customer-supplied destination.
 IF v_url !~ '^https://[A-Za-z0-9.-]+(:[0-9]{1,5})?/api/internal/webhooks/worker$' THEN RETURN; END IF;
 PERFORM private.assert_safe_webhook_url(v_url);
 PERFORM net.http_post(url:=v_url,body:='{}'::jsonb,headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||v_secret),timeout_milliseconds:=45000);
END; $$;
REVOKE ALL ON FUNCTION private.process_webhook_deliveries() FROM PUBLIC,anon,authenticated,service_role;
COMMENT ON FUNCTION private.process_webhook_deliveries() IS 'Cron wakes the operator-configured authenticated Node worker only when a delivery is eligible (pending, retry due or expired lease). No configuration or idle queue means no egress.';
