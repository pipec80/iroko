BEGIN;
SELECT plan(7);

INSERT INTO auth.users (
  id, email, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_confirmed_at, recovery_token, aud, role
) VALUES (
  '00000000-0000-0000-0000-000000007601', 'session-revoke@example.test',
  '{"given_name":"Test","family_name":"Revocation"}', now(), now(), '', now(), '',
  'authenticated', 'authenticated'
);

INSERT INTO auth.sessions (id, user_id, created_at, updated_at) VALUES
  ('00000000-0000-0000-0000-000000007602', '00000000-0000-0000-0000-000000007601', now(), now()),
  ('00000000-0000-0000-0000-000000007603', '00000000-0000-0000-0000-000000007601', now(), now());

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', jsonb_build_object(
  'sub', '00000000-0000-0000-0000-000000007601',
  'session_id', '00000000-0000-0000-0000-000000007602',
  'role', 'authenticated'
)::text, true);
SELECT lives_ok(
  $$SELECT public.revoke_my_session('00000000-0000-0000-0000-000000007603')$$,
  'The owner can revoke the other session'
);
RESET ROLE;

SELECT ok(NOT EXISTS (
  SELECT FROM auth.sessions WHERE id = '00000000-0000-0000-0000-000000007603'
), 'The target session is gone');
SELECT ok(EXISTS (
  SELECT FROM auth.sessions WHERE id = '00000000-0000-0000-0000-000000007602'
), 'The initiating session survives');

SELECT is((SELECT count(*)::int FROM realtime.messages
  WHERE topic = 'user:00000000-0000-0000-0000-000000007601:notifications'
    AND event = 'session_revoked' AND private
    AND payload - 'id' = '{"session_id":"00000000-0000-0000-0000-000000007603"}'::jsonb
), 1, 'The event contains only the revoked session ID on its owner''s private topic');

SELECT ok(NOT has_function_privilege('authenticated', 'private.broadcast_session_revocation()', 'EXECUTE'),
  'Authenticated cannot execute the trigger helper');
SELECT ok(NOT has_function_privilege('anon', 'private.broadcast_session_revocation()', 'EXECUTE'),
  'Anon cannot execute the trigger helper');
SELECT ok(NOT has_function_privilege('service_role', 'private.broadcast_session_revocation()', 'EXECUTE'),
  'Service role cannot execute the trigger helper directly');

SELECT * FROM finish();
ROLLBACK;
