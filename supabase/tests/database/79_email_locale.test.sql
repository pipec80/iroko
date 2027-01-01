-- pgTAP: Auth emails read the language saved in the profile (IRO-35)
-- Run with: pnpm supa:test

BEGIN;
SELECT plan(15);

CREATE FUNCTION pg_temp.sign_up(n int, metadata jsonb) RETURNS void
LANGUAGE sql AS $$
  INSERT INTO auth.users (id, email, raw_user_meta_data, created_at, updated_at,
    confirmation_token, email_confirmed_at, recovery_token, aud, role)
  VALUES (('00000000-0000-0000-0000-00000000790' || n)::uuid, 'Email-Locale-' || n || '@example.com',
    metadata, now(), now(), '', now(), '', 'authenticated', 'authenticated');
$$;
CREATE FUNCTION pg_temp.saved(n int) RETURNS text
LANGUAGE sql AS $$
  SELECT p.locale || '/' || COALESCE(u.raw_user_meta_data ->> 'app_locale', 'none')
  FROM public.profiles p JOIN auth.users u ON u.id = p.id
  WHERE p.id = ('00000000-0000-0000-0000-00000000790' || n)::uuid;
$$;

SELECT pg_temp.sign_up(1, '{"given_name":"Ada","app_locale":"fr"}');
SELECT is(pg_temp.saved(1), 'fr/fr', 'sign-up keeps the language of the page');

SELECT pg_temp.sign_up(2, '{"given_name":"Ada"}');
SELECT is(pg_temp.saved(2), 'es/es', 'without a language the account gets the default one');

SELECT lives_ok($$SELECT pg_temp.sign_up(3, '{"app_locale":"<b>fr</b>"}')$$,
  'an invalid language does not block sign-up');
SELECT is(pg_temp.saved(3), 'es/es', 'an invalid language is replaced by the default one');

SELECT lives_ok($$SELECT pg_temp.sign_up(4, NULL)$$, 'sign-up works without metadata');
SELECT is(pg_temp.saved(4), 'es/es', 'missing metadata is filled with the default language');

SELECT is(public.email_recipient_locale('email-locale-1@EXAMPLE.com'), 'fr',
  'an existing recipient is found in any letter case');
SELECT is(public.email_recipient_locale('nobody@example.com'), NULL,
  'an unknown recipient has no language');
SELECT is(
  (SELECT count(*)::int FROM pg_proc p,
     LATERAL aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
   WHERE p.oid = 'public.email_recipient_locale(text)'::regprocedure AND a.privilege_type = 'EXECUTE'
     AND a.grantee NOT IN ('postgres'::regrole, 'service_role'::regrole)),
  0, 'only the server can look up a recipient');
SELECT is(
  (SELECT count(*)::int FROM pg_proc p,
     LATERAL aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
   WHERE p.proname = 'sync_profile_locale_to_auth' AND a.privilege_type = 'EXECUTE'
     AND a.grantee <> 'postgres'::regrole),
  0, 'no API role can execute the trigger function');

SELECT set_config('request.jwt.claims', json_build_object(
  'sub', '00000000-0000-0000-0000-000000007901', 'role', 'authenticated', 'aal', 'aal1')::text, true);
SET LOCAL role authenticated;
SELECT lives_ok($$SELECT public.update_my_profile(p_locale => 'pt')$$,
  'a person can change their own language');
SELECT lives_ok($$SELECT public.update_my_profile(p_given_name => 'Grace')$$,
  'an edit without language is accepted');
RESET role;

SELECT is(pg_temp.saved(1), 'pt/pt', 'changing the profile updates the Auth copy');
SELECT is(
  (SELECT raw_user_meta_data ->> 'given_name' FROM auth.users
   WHERE id = '00000000-0000-0000-0000-000000007901'),
  'Ada', 'the rest of the Auth metadata is untouched');
SELECT is(pg_temp.saved(2), 'es/es', 'other accounts keep their language');

SELECT * FROM finish();
ROLLBACK;
