-- pgTAP test: Lock down search_path and EXECUTE for SECURITY DEFINER functions.
-- Scoped to our custom schemas (public, private, billing, audit).
-- Run with: pnpm supa:test

BEGIN;
SELECT plan(3);

SELECT is(
  (
    SELECT coalesce(array_agg(p.proname::text ORDER BY p.proname), ARRAY[]::text[])
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE p.prosecdef = true
      AND n.nspname = 'public'
      AND has_function_privilege('anon', p.oid, 'EXECUTE')
  ),
  ARRAY['check_request', 'get_active_plans']::text[],
  'Solo las RPC SECURITY DEFINER públicas documentadas son ejecutables por anon'
);

SELECT is(
  (
    SELECT coalesce(array_agg(p.oid::regprocedure::text ORDER BY p.oid::regprocedure::text), ARRAY[]::text[])
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE p.prosecdef = true
      AND n.nspname IN ('public', 'private', 'billing', 'audit')
      AND NOT (coalesce(p.proconfig, ARRAY[]::text[]) @> ARRAY['search_path=""'])
      -- The private DDL event trigger intentionally resolves only built-ins.
      AND NOT (
        p.oid = 'private.rls_auto_enable()'::regprocedure
        AND p.prorettype = 'pg_catalog.event_trigger'::regtype
        AND coalesce(p.proconfig, ARRAY[]::text[]) @> ARRAY['search_path=pg_catalog']
      )
  ),
  ARRAY[]::text[],
  'SECURITY DEFINER functions use an empty search_path except the private DDL trigger'
);

SELECT is(
  (
    SELECT coalesce(array_agg(DISTINCT p.oid::regprocedure::text ORDER BY p.oid::regprocedure::text), ARRAY[]::text[])
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    CROSS JOIN LATERAL aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) AS acl
    WHERE p.prosecdef = true
      AND n.nspname IN ('public', 'private', 'billing', 'audit')
      AND acl.grantee = 0 AND acl.privilege_type = 'EXECUTE'
  ),
  ARRAY[]::text[],
  'SECURITY DEFINER functions in application schemas have no PUBLIC EXECUTE'
);

SELECT * FROM finish();
ROLLBACK;
