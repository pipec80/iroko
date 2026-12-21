-- pgTAP test: O2T-19 welcome email claim.
-- One claim per account whatever the provider, never on recurring logins,
-- not resettable by the user (column grants) and closed to anon / service_role.
-- Run with: pnpm supa:test

BEGIN;
SELECT plan(10);

INSERT INTO auth.users (id, email, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_confirmed_at, recovery_token, aud, role)
VALUES
  ('00000000-0000-0000-0000-000000006901', 'welcome-new@example.com',
   '{"given_name":"Wel","family_name":"Come"}'::jsonb, now(), now(), '', now(), '',
   'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-000000006902', 'welcome-other@example.com',
   '{"given_name":"Wel","family_name":"Other"}'::jsonb, now(), now(), '', now(), '',
   'authenticated', 'authenticated');

SELECT is(
  (SELECT welcome_email_sent_at FROM public.profiles WHERE id = '00000000-0000-0000-0000-000000006901'),
  NULL,
  'a freshly created account has no welcome marker'
);

SELECT ok(
  NOT has_function_privilege('anon', 'public.claim_welcome_email()', 'EXECUTE'),
  'anon cannot claim the welcome email'
);
SELECT ok(
  NOT has_function_privilege('service_role', 'public.claim_welcome_email()', 'EXECUTE'),
  'service_role cannot claim on behalf of a user'
);
SELECT ok(
  NOT has_column_privilege('authenticated', 'public.profiles', 'welcome_email_sent_at', 'UPDATE'),
  'authenticated cannot reset the marker to receive the email again'
);

SET LOCAL role authenticated;
SELECT set_config('request.jwt.claims', json_build_object(
  'sub', '00000000-0000-0000-0000-000000006901', 'role', 'authenticated')::text, true);

SELECT is(public.claim_welcome_email(), true, 'the first sign-in claims the welcome email');
SELECT is(public.claim_welcome_email(), false, 'a recurring login does not claim again');
SELECT isnt(
  (SELECT welcome_email_sent_at FROM public.profiles WHERE id = '00000000-0000-0000-0000-000000006901'),
  NULL,
  'the claim stores when it happened'
);

SELECT set_config('request.jwt.claims', json_build_object(
  'sub', '00000000-0000-0000-0000-000000006902', 'role', 'authenticated')::text, true);
SELECT is(public.claim_welcome_email(), true, 'claims are per account, not global');

SELECT set_config('request.jwt.claims', '{"role":"authenticated"}', true);
SELECT is(public.claim_welcome_email(), false, 'without a user session nothing is claimed');

RESET role;
SELECT is(
  (SELECT count(*)::integer FROM public.profiles
    WHERE id IN ('00000000-0000-0000-0000-000000006901', '00000000-0000-0000-0000-000000006902')
      AND welcome_email_sent_at IS NOT NULL),
  2,
  'each account holds exactly its own marker'
);

SELECT * FROM finish();
ROLLBACK;
