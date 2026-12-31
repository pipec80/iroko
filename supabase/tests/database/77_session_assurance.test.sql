-- pgTAP: session assurance for people with a verified second factor (IRO-29)
-- Run with: pnpm supa:test
BEGIN;
SELECT plan(31);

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

SELECT * FROM finish();
ROLLBACK;
