BEGIN;
SELECT plan(19);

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
SELECT is(public.saml_admission_status(NULL), 'member',
  'the accepted invitation admits subsequent sessions without a token');
SELECT is(public.get_my_account_role('64000000-0000-0000-0000-000000000020')::text, 'member',
  'SAML admission preserves the invited role');
SELECT is(public.get_my_account_role('64000000-0000-0000-0000-000000000030')::text, NULL::text,
  'the session has no role in the other organization');
SELECT is(public.ensure_initial_organization(), '64000000-0000-0000-0000-000000000020'::uuid,
  'onboarding reuses the mapped organization for an admitted SAML member');
RESET ROLE;

SET LOCAL ROLE service_role;
SELECT is(public.saml_provider_for_organization('64000000-0000-0000-0000-000000000020'),
  '64000000-0000-0000-0000-000000000010'::uuid,
  'an enabled provider is found by the organization identifier');
RESET ROLE;

UPDATE private.saml_organization_providers SET enabled = false
WHERE provider_id = '64000000-0000-0000-0000-000000000010';

SET LOCAL ROLE service_role;
SELECT is(public.saml_provider_for_organization('64000000-0000-0000-0000-000000000020'), NULL::uuid,
  'a disabled provider cannot start new organization sign-ins');
RESET ROLE;

SET LOCAL ROLE authenticated;
SELECT is(public.saml_admission_status(NULL), 'denied',
  'a disabled provider fails admission for an existing session');
RESET ROLE;

UPDATE private.saml_organization_providers SET enabled = true
WHERE provider_id = '64000000-0000-0000-0000-000000000010';

SET LOCAL ROLE authenticated;
SELECT is(public.saml_admission_status(NULL), 'member',
  're-enabling the provider restores admission for a current member');
RESET ROLE;

DELETE FROM public.accounts_memberships
WHERE account_id = '64000000-0000-0000-0000-000000000020'
  AND user_id = '64000000-0000-0000-0000-000000000001';

SET LOCAL ROLE authenticated;
SELECT is(public.saml_admission_status(repeat('a', 64)), 'denied',
  'a removed member cannot regain admission with the consumed invitation');
SELECT throws_ok($$SELECT public.ensure_initial_organization()$$, '42501', 'saml_admission_required',
  'onboarding also rejects a formerly admitted member in the same session');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
