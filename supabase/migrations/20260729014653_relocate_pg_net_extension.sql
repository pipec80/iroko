-- pg_net 0.20.x is not relocatable. Recreate it in `extensions` instead of
-- attempting ALTER EXTENSION ... SET SCHEMA, which Cloud rejects.
-- Fresh installs already place pg_net in extensions. Preserve that instance,
-- which may be owned by Supabase. For legacy installs only, lock the transient
-- queue and refuse to proceed if a request has not been processed.
BEGIN;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_extension
    WHERE extname = 'pg_net' AND extnamespace = 'extensions'::regnamespace
  ) THEN
    RETURN;
  END IF;

  LOCK TABLE net.http_request_queue IN ACCESS EXCLUSIVE MODE;

  IF EXISTS (SELECT 1 FROM net.http_request_queue) THEN
    RAISE EXCEPTION
      'Cannot recreate pg_net while HTTP requests are queued; retry after the queue drains';
  END IF;

  DROP EXTENSION pg_net;
  CREATE EXTENSION pg_net WITH SCHEMA extensions;
END;
$$;
COMMIT;
