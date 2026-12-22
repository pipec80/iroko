-- The activation report runs without a session: it needs these reads and nothing else.
BEGIN;
SELECT plan(8);

SELECT ok(NOT has_table_privilege('service_role', 'public.profiles', 'SELECT'),
  'backend does not read whole profiles');
SELECT ok(NOT has_table_privilege('service_role', 'public.accounts_memberships', 'SELECT'),
  'backend does not read whole memberships');
SELECT ok(NOT has_any_column_privilege('service_role', 'public.profiles', 'INSERT,UPDATE')
  AND NOT has_table_privilege('service_role', 'public.profiles', 'DELETE,TRUNCATE'),
  'backend cannot change profiles directly');
SELECT ok(NOT has_any_column_privilege('service_role', 'public.accounts_memberships', 'INSERT,UPDATE')
  AND NOT has_table_privilege('service_role', 'public.accounts_memberships', 'DELETE,TRUNCATE'),
  'backend cannot change memberships directly');

SET LOCAL ROLE service_role;
SELECT lives_ok(
  $$SELECT user_id FROM public.accounts_memberships
    WHERE account_id = '00000000-0000-0000-0000-000000007400' AND role = 'owner'$$,
  'backend finds the owner of an account');
SELECT lives_ok(
  $$SELECT analytics_consent FROM public.profiles
    WHERE id = '00000000-0000-0000-0000-000000007401'$$,
  'backend reads the analytics consent of a user');
SELECT throws_ok('SELECT phone_number FROM public.profiles', '42501', NULL,
  'personal data stays unreadable');
RESET ROLE;

SELECT ok(NOT has_any_column_privilege('anon', 'public.profiles', 'SELECT')
  AND NOT has_any_column_privilege('anon', 'public.accounts_memberships', 'SELECT'),
  'anon gains no visibility');

SELECT * FROM finish();
ROLLBACK;
