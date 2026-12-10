BEGIN;
SELECT plan(5);

INSERT INTO auth.users (id, aud, email, email_confirmed_at, raw_user_meta_data)
VALUES
  (gen_random_uuid(), 'authenticated', 'auth01-pending@example.invalid', NULL, '{}'::jsonb),
  (gen_random_uuid(), 'authenticated', 'auth01-confirmed@example.invalid', now(), '{}'::jsonb);

SELECT ok(NOT has_function_privilege('anon', 'public.email_auth_recipient_state(text)', 'EXECUTE'),
  'anonymous callers cannot see recipient state');
SELECT ok(NOT has_function_privilege('authenticated', 'public.email_auth_recipient_state(text)', 'EXECUTE'),
  'authenticated callers cannot see recipient state');

SET LOCAL role service_role;
SELECT is(public.email_auth_recipient_state('AUTH01-PENDING@example.invalid'), 'pending',
  'the server can find an unconfirmed account without case sensitivity');
SELECT is(public.email_auth_recipient_state('auth01-confirmed@example.invalid'), 'confirmed',
  'the server can find a confirmed account');
SELECT is(public.email_auth_recipient_state('auth01-missing@example.invalid'), 'missing',
  'an unknown account returns the missing state');
RESET role;

SELECT * FROM finish();
ROLLBACK;
