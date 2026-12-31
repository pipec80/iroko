-- pgTAP: session assurance for people with a verified second factor (IRO-29)
-- Run with: pnpm supa:test
BEGIN;
SELECT plan(48);

-- a001: verified TOTP. b002: no factor. c003: unverified TOTP. d004: verified phone.
INSERT INTO auth.users (id, email, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_confirmed_at, recovery_token, aud, role)
SELECT id, email, '{}'::jsonb, now(), now(), '', now(), '', 'authenticated', 'authenticated'
FROM (VALUES
  ('00000000-0000-0000-0000-00000077a001'::uuid, 'assurance-totp@example.test'),
  ('00000000-0000-0000-0000-00000077b002'::uuid, 'assurance-none@example.test'),
  ('00000000-0000-0000-0000-00000077c003'::uuid, 'assurance-unverified@example.test'),
  ('00000000-0000-0000-0000-00000077d004'::uuid, 'assurance-phone@example.test')
) AS fixture(id, email);

INSERT INTO auth.mfa_factors (id, user_id, friendly_name, factor_type, status, secret, phone, created_at, updated_at)
VALUES
  ('00000000-0000-0000-0000-00000077a011', '00000000-0000-0000-0000-00000077a001', 'totp', 'totp', 'verified', 'fixture', NULL, now(), now()),
  ('00000000-0000-0000-0000-00000077c013', '00000000-0000-0000-0000-00000077c003', 'pending', 'totp', 'unverified', 'fixture', NULL, now(), now()),
  ('00000000-0000-0000-0000-00000077d014', '00000000-0000-0000-0000-00000077d004', 'phone', 'phone', 'verified', NULL, '+15005550006', now(), now());

CREATE FUNCTION pg_temp.sign_in(p_user text, p_aal text) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', jsonb_strip_nulls(jsonb_build_object(
    'sub', '00000000-0000-0000-0000-00000077' || p_user, 'aal', p_aal, 'role', 'authenticated'))::text, true);
$$;

-- NULL when the request is admitted; otherwise "<http status> <message>".
CREATE FUNCTION pg_temp.api_refusal(p_method text, p_path text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_message text; v_detail text;
BEGIN
  PERFORM set_config('request.method', p_method, true), set_config('request.path', p_path, true);
  PERFORM public.check_request();
  RETURN NULL;
EXCEPTION WHEN SQLSTATE 'PGRST' THEN
  GET STACKED DIAGNOSTICS v_message = MESSAGE_TEXT, v_detail = PG_EXCEPTION_DETAIL;
  RETURN (v_detail::jsonb ->> 'status') || ' ' || (v_message::jsonb ->> 'message');
END;
$$;

-- Function -------------------------------------------------------------------
SELECT pg_temp.sign_in('a001', 'aal1');
SELECT is(private.session_meets_mfa(), false, 'verified TOTP at aal1 does not meet the requirement');
SELECT pg_temp.sign_in('a001', NULL);
SELECT is(private.session_meets_mfa(), false, 'verified TOTP without an aal claim does not meet it');
SELECT pg_temp.sign_in('a001', 'aal2');
SELECT is(private.session_meets_mfa(), true, 'verified TOTP at aal2 meets it');
SELECT pg_temp.sign_in('b002', 'aal1');
SELECT is(private.session_meets_mfa(), true, 'a person without factors meets it at aal1');
SELECT pg_temp.sign_in('c003', 'aal1');
SELECT is(private.session_meets_mfa(), true, 'an unverified factor never blocks');
SELECT pg_temp.sign_in('d004', 'aal1');
SELECT is(private.session_meets_mfa(), false, 'a verified phone factor counts like TOTP');
SELECT set_config('request.jwt.claims', '', true);
SELECT is(private.session_meets_mfa(), true, 'no identity has no factor to verify');
SELECT ok(has_function_privilege('authenticated', 'private.session_meets_mfa()', 'execute'), 'row policies can evaluate it');
SELECT ok(NOT has_function_privilege('anon', 'private.session_meets_mfa()', 'execute'), 'anon cannot execute it');

-- Data API gate --------------------------------------------------------------
SELECT pg_temp.sign_in('a001', 'aal1');
SELECT is(pg_temp.api_refusal('GET', '/profiles'), '403 mfa_required', 'table reads are refused');
SELECT is(pg_temp.api_refusal('HEAD', '/profiles'), '403 mfa_required', 'HEAD is refused');
SELECT is(pg_temp.api_refusal('PATCH', '/profiles'), '403 mfa_required', 'table writes are refused');
SELECT is(pg_temp.api_refusal('GET', '/rpc/export_my_data'), '403 mfa_required', 'RPC through GET is refused');
SELECT is(pg_temp.api_refusal('POST', '/rpc/export_my_data'), '403 mfa_required', 'RPC through POST is refused');
SELECT is(pg_temp.api_refusal('POST', '/rpc/graphql'), '403 mfa_required', 'GraphQL is refused');
SELECT is(pg_temp.api_refusal('POST', '/rpc/consume_recovery_code'), '403 mfa_required', 'the unused recovery RPC is refused');
SELECT is(pg_temp.api_refusal('POST', '/rpc/not_created_yet'), '403 mfa_required', 'an unlisted RPC is refused by default');
SELECT is(pg_temp.api_refusal('POST', '/rpc/begin_mfa_recovery/'), '403 mfa_required', 'exceptions match the exact path');
SELECT is(pg_temp.api_refusal('GET', NULL), '403 mfa_required', 'a missing path is refused');

SELECT is(pg_temp.api_refusal('POST', '/rpc/begin_mfa_recovery'), NULL, 'recovery stays available');
SELECT is(pg_temp.api_refusal('POST', '/rpc/saml_admission_status'), NULL, 'SAML admission stays available');
SELECT is(pg_temp.api_refusal('POST', '/rpc/end_impersonation_session'), NULL, 'closing an impersonation stays available');
SELECT is(pg_temp.api_refusal('POST', '/rpc/get_active_plans'), NULL, 'public prices stay available');

SELECT pg_temp.sign_in('a001', 'aal2');
SELECT is(pg_temp.api_refusal('GET', '/profiles'), NULL, 'aal2 reads');
SELECT is(pg_temp.api_refusal('POST', '/rpc/export_my_data'), NULL, 'aal2 calls RPC');
SELECT pg_temp.sign_in('b002', 'aal1');
SELECT is(pg_temp.api_refusal('GET', '/profiles'), NULL, 'a person without factors reads');
SELECT is(pg_temp.api_refusal('POST', '/rpc/export_my_data'), NULL, 'a person without factors calls RPC');
SELECT pg_temp.sign_in('c003', 'aal1');
SELECT is(pg_temp.api_refusal('GET', '/profiles'), NULL, 'an unfinished enrollment does not lock anyone out');
SELECT set_config('request.jwt.claims', '{"role":"anon"}', true);
SELECT is(pg_temp.api_refusal('GET', '/rpc/get_active_plans'), NULL, 'anon is unaffected');
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
SELECT is(pg_temp.api_refusal('POST', '/rpc/anything'), NULL, 'service_role is unaffected');

SELECT ok(
  (SELECT 'pgrst.db_pre_request=public.check_request' = ANY (rolconfig) FROM pg_roles WHERE rolname = 'authenticator'),
  'PostgREST runs the gate before every request');

-- Row policies ----------------------------------------------------------------
-- a001 (verified factor) and b002 (no factor) own the same team.
INSERT INTO public.accounts (id, type, name, slug, created_by)
VALUES ('00000000-0000-0000-0000-000000771000', 'team', 'Assurance Org', 'assurance-org', '00000000-0000-0000-0000-00000077a001');
INSERT INTO public.accounts_memberships (account_id, user_id, role)
VALUES ('00000000-0000-0000-0000-000000771000', '00000000-0000-0000-0000-00000077a001', 'owner'),
       ('00000000-0000-0000-0000-000000771000', '00000000-0000-0000-0000-00000077b002', 'owner');
INSERT INTO public.projects (id, account_id, name, slug)
VALUES ('00000000-0000-0000-0000-000000772000', '00000000-0000-0000-0000-000000771000', 'Fixture', 'fixture');
INSERT INTO public.documents (project_id, account_id, name)
VALUES ('00000000-0000-0000-0000-000000772000', '00000000-0000-0000-0000-000000771000', 'Fixture');
INSERT INTO public.notifications (user_id, type, title)
VALUES ('00000000-0000-0000-0000-00000077a001', 'info', 'Fixture'), ('00000000-0000-0000-0000-00000077b002', 'info', 'Fixture');
INSERT INTO public.announcements (title) VALUES ('Assurance fixture');
INSERT INTO storage.objects (bucket_id, name)
VALUES ('avatars', '00000000-0000-0000-0000-00000077a001/fixture.png'), ('avatars', '00000000-0000-0000-0000-00000077b002/fixture.png');

-- What the current caller can read and write directly, without the API gate.
CREATE FUNCTION pg_temp.direct_access() RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
  v_uid text := (SELECT auth.uid())::text;
  v_result jsonb;
  v_rows integer;
  v_write record;
BEGIN
  SELECT jsonb_build_object(
    'profiles', (SELECT count(*) FROM public.profiles),
    'projects', (SELECT count(*) FROM public.projects),
    'documents', (SELECT count(*) FROM public.documents),
    'notifications', (SELECT count(*) FROM public.notifications),
    'announcements', (SELECT count(*) FROM public.announcements WHERE title = 'Assurance fixture'),
    'files', (SELECT count(*) FROM storage.objects WHERE bucket_id = 'avatars')) INTO v_result;
  FOR v_write IN SELECT * FROM (VALUES
    ('update profile', 'UPDATE public.profiles SET given_name = ''Changed'''),
    ('insert project', format('INSERT INTO public.projects (account_id, name, slug) VALUES (%L, ''New'', %L)', '00000000-0000-0000-0000-000000771000', gen_random_uuid())),
    ('update document', 'UPDATE public.documents SET description = ''Changed'''),
    ('insert file', format('INSERT INTO storage.objects (bucket_id, name) VALUES (''avatars'', %L)', v_uid || '/new.png')),
    ('send presence', 'INSERT INTO realtime.messages (topic, extension, event, payload, private) VALUES (''account:00000000-0000-0000-0000-000000771000:presence'', ''presence'', ''sync'', ''{}'', true)')
  ) AS w(label, statement) LOOP
    BEGIN
      EXECUTE v_write.statement;
      GET DIAGNOSTICS v_rows = ROW_COUNT;
      v_result := v_result || jsonb_build_object(v_write.label, v_rows);
    EXCEPTION WHEN insufficient_privilege THEN
      v_result := v_result || jsonb_build_object(v_write.label, 'refused');
    END;
  END LOOP;
  RETURN v_result || jsonb_build_object('presence', (SELECT count(*) FROM realtime.messages
    WHERE topic = 'account:00000000-0000-0000-0000-000000771000:presence'));
END;
$$;

SELECT pg_temp.sign_in('a001', 'aal1');
SET LOCAL ROLE authenticated;
SELECT is(pg_temp.direct_access(), '{"profiles":0,"projects":0,"documents":0,"notifications":0,"announcements":0,"files":0,
  "update profile":0,"insert project":"refused","update document":0,"insert file":"refused","send presence":"refused","presence":0}'::jsonb,
  'a verified factor at aal1 neither reads nor writes');
RESET ROLE;

SELECT pg_temp.sign_in('a001', 'aal2');
SET LOCAL ROLE authenticated;
SELECT is(pg_temp.direct_access(), '{"profiles":1,"projects":1,"documents":1,"notifications":1,"announcements":1,"files":1,
  "update profile":1,"insert project":1,"update document":1,"insert file":1,"send presence":1,"presence":1}'::jsonb,
  'the same person reads and writes at aal2');
SELECT pg_temp.sign_in('a001', 'aal1');
SELECT is((SELECT count(*)::int FROM realtime.messages WHERE topic LIKE 'account:%:presence'), 0,
  'existing presence messages stay hidden at aal1');
RESET ROLE;

SELECT pg_temp.sign_in('b002', 'aal1');
SET LOCAL ROLE authenticated;
SELECT is(pg_temp.direct_access(), '{"profiles":1,"projects":2,"documents":1,"notifications":1,"announcements":1,"files":1,
  "update profile":1,"insert project":1,"update document":1,"insert file":1,"send presence":1,"presence":2}'::jsonb,
  'a person without factors keeps the same access');
RESET ROLE;

-- A new table reachable by authenticated must carry the same policy.
SELECT is_empty($$
  SELECT c.oid::regclass
  FROM pg_class c
  WHERE c.relkind IN ('r', 'p', 'v', 'm', 'f')
    AND (c.oid IN ('storage.objects'::regclass, 'realtime.messages'::regclass)
      OR (c.relnamespace = 'public'::regnamespace
        AND (has_table_privilege('authenticated', c.oid, 'SELECT, INSERT, UPDATE, DELETE')
          OR has_any_column_privilege('authenticated', c.oid, 'SELECT, INSERT, UPDATE'))))
    AND NOT EXISTS (
      SELECT 1 FROM pg_policy p
      WHERE p.polrelid = c.oid AND NOT p.polpermissive AND p.polcmd = '*'
        AND p.polroles = ARRAY['authenticated'::regrole::oid]
        AND pg_get_expr(p.polqual, p.polrelid) = '( SELECT private.session_meets_mfa() AS session_meets_mfa)'
        AND pg_get_expr(p.polwithcheck, p.polrelid) = '( SELECT private.session_meets_mfa() AS session_meets_mfa)')
$$, 'every table authenticated can reach requires session assurance');

-- Second check inside the most harmful RPC --------------------------------------
-- Called directly, so it holds even if PostgREST loses its db_pre_request setting.
SELECT ok(NOT has_function_privilege('authenticated', 'private.assert_session_mfa()', 'execute'), 'clients cannot call the assertion');

SELECT pg_temp.sign_in('a001', 'aal1');
SET LOCAL ROLE authenticated;
SELECT throws_ok('SELECT public.export_my_data()', '42501', 'mfa_required', 'export needs the second factor');
SELECT throws_ok($$SELECT public.create_api_key('00000000-0000-0000-0000-000000771000', 'Key')$$, '42501', 'mfa_required', 'an API key needs the second factor');
SELECT throws_ok($$SELECT public.transfer_ownership('00000000-0000-0000-0000-000000771000', '00000000-0000-0000-0000-00000077b002')$$, '42501', 'mfa_required', 'a transfer needs the second factor');
SELECT throws_ok('SELECT public.delete_my_account()', '42501', 'mfa_required', 'deletion needs the second factor');
SELECT throws_ok('SELECT public.request_account_deletion()', '42501', 'mfa_required', 'the other deletion entry point needs it too');
RESET ROLE;
SELECT is((SELECT count(*)::int FROM public.profiles WHERE id = '00000000-0000-0000-0000-00000077a001' AND deleted_at IS NULL), 1, 'refused deletions leave the account active');

SELECT pg_temp.sign_in('b002', 'aal1');
SET LOCAL ROLE authenticated;
SELECT is(public.export_my_data() #>> '{auth,email}', 'assurance-none@example.test', 'a person without factors still exports');
SELECT isnt_empty($$SELECT * FROM public.create_api_key('00000000-0000-0000-0000-000000771000', 'Key')$$, 'a person without factors still creates keys');
RESET ROLE;

SELECT pg_temp.sign_in('a001', 'aal2');
SET LOCAL ROLE authenticated;
SELECT is(public.export_my_data() #>> '{auth,email}', 'assurance-totp@example.test', 'aal2 exports');
SELECT lives_ok($$SELECT public.transfer_ownership('00000000-0000-0000-0000-000000771000', '00000000-0000-0000-0000-00000077b002')$$, 'aal2 transfers');
SELECT lives_ok('SELECT public.delete_my_account()', 'aal2 deletes the account');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
