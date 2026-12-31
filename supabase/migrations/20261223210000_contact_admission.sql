-- DS-C: reserve quota before sending public contact notifications.
CREATE TABLE private.contact_admissions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  client_ip inet NOT NULL,
  admitted_at timestamptz NOT NULL
);
CREATE INDEX contact_admissions_expiry ON private.contact_admissions(admitted_at);
ALTER TABLE private.contact_admissions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.contact_admissions FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.admit_contact_submission(p_client_ip inet) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_now timestamptz;
  v_total bigint;
  v_client_total bigint;
BEGIN
  IF p_client_ip IS NULL OR masklen(p_client_ip) <> (CASE family(p_client_ip) WHEN 4 THEN 32 ELSE 128 END) THEN
    RETURN false;
  END IF;

  -- The site-wide budget and the per-client budget share the same transaction lock.
  PERFORM pg_advisory_xact_lock(12012304, 0);
  v_now := clock_timestamp();

  SELECT count(*), count(*) FILTER (
    WHERE client_ip = p_client_ip AND admitted_at > v_now - interval '15 minutes'
  )
  INTO v_total, v_client_total
  FROM private.contact_admissions
  WHERE admitted_at > v_now - interval '24 hours';

  IF v_total >= 20 OR v_client_total >= 3 THEN
    RETURN false;
  END IF;

  INSERT INTO private.contact_admissions (client_ip, admitted_at) VALUES (p_client_ip, v_now);
  RETURN true;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.admit_contact_submission(inet)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admit_contact_submission(inet) TO service_role;

CREATE FUNCTION private.cleanup_contact_admissions() RETURNS void
LANGUAGE sql SET search_path = ''
AS $$
  DELETE FROM private.contact_admissions
  WHERE id IN (
    SELECT id FROM private.contact_admissions
    WHERE admitted_at <= statement_timestamp() - interval '24 hours'
    ORDER BY admitted_at LIMIT 1000
  );
$$;
REVOKE EXECUTE ON FUNCTION private.cleanup_contact_admissions()
  FROM PUBLIC, anon, authenticated, service_role;

DO $$
DECLARE
  v_job record;
BEGIN
  SELECT jobid, command INTO STRICT v_job FROM cron.job WHERE jobname = 'cleanup-rate-limits';
  IF strpos(v_job.command, 'private.cleanup_contact_admissions()') = 0 THEN
    PERFORM cron.alter_job(
      job_id := v_job.jobid,
      command := v_job.command || E'\nSELECT private.cleanup_contact_admissions();'
    );
  END IF;
END;
$$;
