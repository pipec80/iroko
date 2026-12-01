BEGIN;
SELECT plan(10);

INSERT INTO auth.users (id, aud, email, email_confirmed_at, phone, phone_confirmed_at, is_sso_user, banned_until, raw_user_meta_data)
VALUES
  ('65000000-0000-0000-0000-000000000001', 'authenticated', 'verified-phone@example.invalid', now(), '15555550131', now(), false, NULL, '{}'),
  ('65000000-0000-0000-0000-000000000002', 'authenticated', 'pending-phone@example.invalid', now(), '15555550132', NULL, false, NULL, '{}'),
  ('65000000-0000-0000-0000-000000000003', 'authenticated', 'pending-mail@example.invalid', NULL, '15555550133', now(), false, NULL, '{}'),
  ('65000000-0000-0000-0000-000000000004', 'authenticated', 'saml-phone@example.invalid', now(), '15555550134', now(), true, NULL, '{}'),
  ('65000000-0000-0000-0000-000000000005', 'authenticated', 'banned-phone@example.invalid', now(), '15555550135', now(), false, now() + interval '1 hour', '{}');

SELECT ok(NOT has_function_privilege('anon', 'public.phone_auth_recipient(text)', 'EXECUTE'), 'anonymous callers cannot look up recipients');
SELECT ok(NOT has_function_privilege('authenticated', 'public.phone_auth_recipient(text)', 'EXECUTE'), 'signed-in callers cannot look up recipients');

SET LOCAL ROLE service_role;
SELECT is(public.phone_auth_recipient('+15555550131'), '65000000-0000-0000-0000-000000000001'::uuid, 'eligible phone resolves to the existing Auth UUID');
SELECT is(public.phone_auth_recipient('15555550131'), NULL::uuid, 'the input must be canonical E.164');
SELECT is(public.phone_auth_recipient('+15555550132'), NULL::uuid, 'a pending Auth phone is ineligible');
SELECT is(public.phone_auth_recipient('+15555550133'), NULL::uuid, 'a pending email is ineligible');
SELECT is(public.phone_auth_recipient('+15555550134'), NULL::uuid, 'an SSO account is ineligible');
SELECT is(public.phone_auth_recipient('+15555550135'), NULL::uuid, 'a banned account is ineligible');
SELECT is(public.phone_auth_recipient('+15555550136'), NULL::uuid, 'an unknown phone is ineligible');
RESET ROLE;

INSERT INTO auth.mfa_factors (id, user_id, factor_type, status, phone, created_at, updated_at)
VALUES ('65000000-0000-0000-0000-000000000020', '65000000-0000-0000-0000-000000000001', 'phone', 'verified', '+15555550131', now(), now());

SET LOCAL ROLE service_role;
SELECT is(public.phone_auth_recipient('+15555550131'), NULL::uuid, 'the same phone cannot serve as both login and second factor');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
