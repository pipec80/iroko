-- pgTAP test: O2.8 F15 — a Robot template import leaves one summarized
-- activity event for its organization (not one per replaced row), visible to
-- the account audit viewer, and a rejected import leaves none.
-- Run with: pnpm supa:test

BEGIN;
SELECT plan(7);

INSERT INTO auth.users (id, email, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_confirmed_at, recovery_token, aud, role)
VALUES
  ('00000000-0000-0000-0000-000000006801', 'robot-import-owner@example.com',
   '{"given_name":"Robot","family_name":"Owner"}'::jsonb, now(), now(), '', now(), '',
   'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-000000006802', 'robot-import-viewer@example.com',
   '{"given_name":"Robot","family_name":"Viewer"}'::jsonb, now(), now(), '', now(), '',
   'authenticated', 'authenticated');

INSERT INTO public.accounts (id, type, name, slug, created_by)
VALUES ('00000000-0000-0000-0000-000000006810', 'team', 'Robot Import', 'robot-import-6810',
  '00000000-0000-0000-0000-000000006801');
INSERT INTO public.accounts_memberships (account_id, user_id, role) VALUES
  ('00000000-0000-0000-0000-000000006810', '00000000-0000-0000-0000-000000006801', 'owner'),
  ('00000000-0000-0000-0000-000000006810', '00000000-0000-0000-0000-000000006802', 'viewer');

SET LOCAL role authenticated;
SELECT set_config('request.jwt.claims', json_build_object(
  'sub', '00000000-0000-0000-0000-000000006801', 'role', 'authenticated')::text, true);

SELECT lives_ok(
  $$SELECT public.replace_robot_config(
    '00000000-0000-0000-0000-000000006810',
    '[{"time":"08:00","activity_type":"General"},{"time":"09:00"}]'::jsonb,
    '[{"name":"Ana","phone":"1"}]'::jsonb,
    '[]'::jsonb)$$,
  'the owner imports a template'
);
RESET role;

SELECT is(
  (SELECT count(*)::int FROM audit.logs
    WHERE account_id = '00000000-0000-0000-0000-000000006810' AND resource_type = 'robot_config'),
  1,
  'one import produces exactly one activity event'
);
SELECT results_eq(
  $$SELECT actor_id, action::text, resource_id FROM audit.logs
    WHERE account_id = '00000000-0000-0000-0000-000000006810' AND resource_type = 'robot_config'$$,
  $$VALUES ('00000000-0000-0000-0000-000000006801'::uuid, 'import'::text,
    '00000000-0000-0000-0000-000000006810'::text)$$,
  'the event records the importer, the import action and the organization'
);
SELECT is(
  (SELECT new_data FROM audit.logs
    WHERE account_id = '00000000-0000-0000-0000-000000006810' AND resource_type = 'robot_config'),
  '{"routines": 2, "contacts": 1, "memories": 0}'::jsonb,
  'the event summarizes how many rows each sheet brought'
);

SET LOCAL role authenticated;
SELECT results_eq(
  $$SELECT action::text, resource_type FROM public.get_account_audit_logs(
    '00000000-0000-0000-0000-000000006810', 20, NULL, NULL, NULL, 'robot_config')$$,
  $$VALUES ('import'::text, 'robot_config'::text)$$,
  'the activity viewer lists the import when filtering by Robot template'
);

SELECT set_config('request.jwt.claims', json_build_object(
  'sub', '00000000-0000-0000-0000-000000006802', 'role', 'authenticated')::text, true);
SELECT throws_ok(
  $$SELECT public.replace_robot_config('00000000-0000-0000-0000-000000006810',
    '[]'::jsonb, '[]'::jsonb, '[]'::jsonb)$$,
  '42501', 'not_authorized', 'a viewer cannot import'
);
RESET role;
SELECT is(
  (SELECT count(*)::int FROM audit.logs
    WHERE account_id = '00000000-0000-0000-0000-000000006810' AND resource_type = 'robot_config'),
  1,
  'a rejected import leaves no activity event'
);

SELECT * FROM finish();
ROLLBACK;
