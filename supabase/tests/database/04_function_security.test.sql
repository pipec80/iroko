-- pgTAP test: All SECURITY DEFINER functions in our schemas have search_path set
-- Prevents search_path injection attacks on privilege-escalating functions.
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
    SELECT count(*)::int
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE p.prosecdef = true
      AND n.nspname IN ('public', 'private', 'billing', 'audit')
      AND NOT (
        p.proconfig IS NOT NULL
        AND EXISTS (
          SELECT 1 FROM unnest(p.proconfig) AS cfg
          WHERE cfg LIKE 'search_path=%'
        )
      )
  ),
  0,
  'All SECURITY DEFINER functions in our schemas have search_path set'
);

SELECT is(
  (
    SELECT count(*)::int
    FROM pg_proc p
    CROSS JOIN LATERAL aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) AS acl
    WHERE p.oid = 'public.get_active_plans()'::regprocedure
      AND acl.grantee = 0 AND acl.privilege_type = 'EXECUTE'
  ),
  0,
  'get_active_plans limita EXECUTE a roles con grants explícitos'
);

SELECT * FROM finish();
ROLLBACK;
