BEGIN;
SELECT plan(9);

INSERT INTO auth.users (id, aud, email, email_confirmed_at, is_sso_user, raw_user_meta_data)
VALUES
  ('64000000-0000-0000-0000-000000000001', 'authenticated', 'saml-fixture@example.invalid', now(), true, '{}'),
  ('64000000-0000-0000-0000-000000000002', 'authenticated', 'owner-saml-fixture@example.invalid', now(), false, '{}');

INSERT INTO auth.identities (provider_id, user_id, identity_data, provider)
VALUES ('saml-fixture', '64000000-0000-0000-0000-000000000001', '{"email":"saml-fixture@example.invalid"}',
  'sso:64000000-0000-0000-0000-000000000010');

INSERT INTO public.accounts (id, type, name, slug, created_by)
VALUES
  ('64000000-0000-0000-0000-000000000020', 'team', 'SAML fixture A', 'saml-fixture-a', '64000000-0000-0000-0000-000000000002'),
  ('64000000-0000-0000-0000-000000000030', 'team', 'SAML fixture B', 'saml-fixture-b', '64000000-0000-0000-0000-000000000002');

INSERT INTO public.invitations (account_id, email, role, token_hash)
VALUES
  ('64000000-0000-0000-0000-000000000020', 'saml-fixture@example.invalid', 'member',
    encode(extensions.digest(repeat('a', 64), 'sha256'), 'hex')),
  ('64000000-0000-0000-0000-000000000030', 'saml-fixture@example.invalid', 'member',
    encode(extensions.digest(repeat('b', 64), 'sha256'), 'hex'));

INSERT INTO private.saml_organization_providers (provider_id, account_id, enabled)
VALUES ('64000000-0000-0000-0000-000000000010', '64000000-0000-0000-0000-000000000020', true);

SELECT ok(NOT has_function_privilege('authenticated', 'public.saml_provider_for_organization(text)', 'EXECUTE'),
  'provider lookup requires the server role');
SELECT ok(NOT has_function_privilege('anon', 'public.saml_admission_status(text)', 'EXECUTE'),
  'anonymous callers cannot request admission');

SELECT set_config('request.jwt.claims', '{"sub":"64000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
SELECT is(public.saml_admission_status(NULL), 'denied',
  'a new SAML user requires an invitation');
SELECT is(public.saml_admission_status(repeat('b', 64)), 'denied',
  'an invitation for another organization cannot grant SAML admission');
SELECT is(public.saml_admission_status(repeat('a', 64)), 'invited',
  'the mapped organization can admit its own invited SAML user');
SELECT throws_ok($$SELECT public.create_team('Unauthorized team')$$, '42501', 'saml_team_creation_disabled',
  'direct team creation is disabled for a managed SAML identity');
SELECT throws_ok($$SELECT public.ensure_initial_organization()$$, '42501', 'saml_admission_required',
  'direct onboarding cannot auto-provision for a nonmember');
SELECT throws_ok($$SELECT * FROM public.accept_invitation(repeat('b', 64))$$, '42501', 'saml_tenant_mismatch',
  'direct invite acceptance cannot cross the provider boundary');
SELECT lives_ok($$SELECT * FROM public.accept_invitation(repeat('a', 64))$$,
  'the existing invitation RPC can finish admission into the mapped organization');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
