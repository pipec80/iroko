-- pgTAP test: O2.8 F14 session details (device name + approximate city).
-- Covers list_my_sessions' new columns, rename_my_session ownership and
-- validation, record_my_session_location (current session only, sanitized,
-- ignored for foreign sessions), cascade on session revocation and the anon
-- boundary. Run with: pnpm supa:test

BEGIN;
SELECT plan(19);

INSERT INTO auth.users (id, email, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_confirmed_at, recovery_token, aud, role)
VALUES
  ('00000000-0000-0000-0000-000000006701', 'session-owner@example.com',
   '{"given_name":"Ses","family_name":"Owner"}'::jsonb, now(), now(), '', now(), '',
   'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-000000006702', 'session-other@example.com',
   '{"given_name":"Ses","family_name":"Other"}'::jsonb, now(), now(), '', now(), '',
   'authenticated', 'authenticated');

INSERT INTO auth.sessions (id, user_id, created_at, updated_at, refreshed_at, not_after)
VALUES
  ('00000000-0000-0000-0000-000000006751', '00000000-0000-0000-0000-000000006701',
   now() - interval '2 days', now() - interval '2 days', (now() - interval '1 hour') AT TIME ZONE 'UTC', NULL),
  ('00000000-0000-0000-0000-000000006752', '00000000-0000-0000-0000-000000006701',
   now() - interval '3 days', now() - interval '3 days', NULL, NULL),
  ('00000000-0000-0000-0000-000000006753', '00000000-0000-0000-0000-000000006702',
   now(), now(), NULL, NULL);

SET LOCAL role authenticated;
SELECT set_config('request.jwt.claims', json_build_object(
  'sub', '00000000-0000-0000-0000-000000006701', 'role', 'authenticated',
  'session_id', '00000000-0000-0000-0000-000000006751')::text, true);

SELECT results_eq(
  $$SELECT id FROM public.list_my_sessions()$$,
  $$VALUES ('00000000-0000-0000-0000-000000006751'::uuid), ('00000000-0000-0000-0000-000000006752'::uuid)$$,
  'sessions are ordered by last activity, which counts the token refresh'
);
SELECT ok(
  (SELECT last_active_at > now() - interval '2 hours' FROM public.list_my_sessions()
    WHERE id = '00000000-0000-0000-0000-000000006751'),
  'last_active_at reflects refreshed_at as UTC'
);
SELECT ok(
  (SELECT device_name IS NULL AND city IS NULL AND country IS NULL FROM public.list_my_sessions()
    WHERE id = '00000000-0000-0000-0000-000000006752'),
  'sessions without details list null name and location'
);

SELECT lives_ok(
  $$SELECT public.rename_my_session('00000000-0000-0000-0000-000000006752', '  PC de la oficina  ')$$,
  'the caller can name their own session'
);
SELECT is(
  (SELECT device_name FROM public.list_my_sessions() WHERE id = '00000000-0000-0000-0000-000000006752'),
  'PC de la oficina',
  'the name is stored trimmed'
);
SELECT throws_ok(
  $$SELECT public.rename_my_session('00000000-0000-0000-0000-000000006753', 'ajena')$$,
  'P0002', 'session_not_found', 'the caller cannot name another user''s session'
);
SELECT throws_ok(
  format('SELECT public.rename_my_session(%L, %L)', '00000000-0000-0000-0000-000000006752', repeat('x', 61)),
  '22023', 'session_name_too_long', 'names over 60 characters are rejected'
);
SELECT lives_ok(
  $$SELECT public.rename_my_session('00000000-0000-0000-0000-000000006752', '   ')$$,
  'a blank name clears the device name'
);
SELECT is(
  (SELECT device_name FROM public.list_my_sessions() WHERE id = '00000000-0000-0000-0000-000000006752'),
  NULL,
  'the cleared name lists as null'
);

SELECT lives_ok(
  $$SELECT public.record_my_session_location('  Santiago  ', 'cl')$$,
  'the current session location can be recorded'
);
SELECT results_eq(
  $$SELECT city, country FROM public.list_my_sessions() WHERE id = '00000000-0000-0000-0000-000000006751'$$,
  $$VALUES ('Santiago'::text, 'CL'::text)$$,
  'the location is stored on the current session, trimmed and upper-cased'
);
SELECT lives_ok(
  $$SELECT public.record_my_session_location('Valparaíso', 'not-a-code')$$,
  'an invalid country code does not fail the request'
);
SELECT results_eq(
  $$SELECT city, country FROM public.list_my_sessions() WHERE id = '00000000-0000-0000-0000-000000006751'$$,
  $$VALUES ('Valparaíso'::text, 'CL'::text)$$,
  'an invalid country code is ignored (the stored one stays) while the city updates'
);

SELECT lives_ok(
  $$SELECT public.record_my_session_location('', 'CL')$$,
  'a request that only carries the country is accepted'
);
SELECT results_eq(
  $$SELECT city, country FROM public.list_my_sessions() WHERE id = '00000000-0000-0000-0000-000000006751'$$,
  $$VALUES ('Valparaíso'::text, 'CL'::text)$$,
  'a missing city keeps the stored one instead of erasing it'
);

-- A token whose session belongs to someone else must not write anything.
SELECT set_config('request.jwt.claims', json_build_object(
  'sub', '00000000-0000-0000-0000-000000006701', 'role', 'authenticated',
  'session_id', '00000000-0000-0000-0000-000000006753')::text, true);
SELECT lives_ok(
  $$SELECT public.record_my_session_location('Lima', 'PE')$$,
  'a foreign session id is ignored without error'
);
RESET role;
SELECT is(
  (SELECT count(*)::int FROM private.session_details WHERE session_id = '00000000-0000-0000-0000-000000006753'),
  0,
  'no details are written for a session the caller does not own'
);

DELETE FROM auth.sessions WHERE id = '00000000-0000-0000-0000-000000006751';
SELECT is(
  (SELECT count(*)::int FROM private.session_details WHERE session_id = '00000000-0000-0000-0000-000000006751'),
  0,
  'details disappear with their session'
);

SET LOCAL role anon;
SELECT throws_ok(
  $$SELECT public.rename_my_session('00000000-0000-0000-0000-000000006752', 'x')$$,
  '42501', NULL, 'anon cannot call rename_my_session'
);
RESET role;

SELECT * FROM finish();
ROLLBACK;
