-- T3: account lookups and notification updates under an unchanged authenticated identity.
BEGIN;
SELECT plan(12);

SELECT set_config('test.t3_actor', gen_random_uuid()::text, true);
SELECT set_config('test.t3_peer', gen_random_uuid()::text, true);
SELECT set_config('test.t3_team', gen_random_uuid()::text, true);
INSERT INTO auth.users (id, email, email_confirmed_at, raw_user_meta_data)
SELECT id, id::text || '@example.invalid', now(), '{}'::jsonb
FROM (VALUES (current_setting('test.t3_actor')::uuid),
             (current_setting('test.t3_peer')::uuid)) AS identities(id);

INSERT INTO public.accounts (id, type, name, slug, created_by)
VALUES (current_setting('test.t3_team')::uuid, 'team', 'T3 live membership',
        't3-live-' || current_setting('test.t3_team'), current_setting('test.t3_peer')::uuid);
INSERT INTO public.accounts_memberships (account_id, user_id, role, created_at)
VALUES
  (current_setting('test.t3_team')::uuid, current_setting('test.t3_peer')::uuid, 'owner', now()),
  (current_setting('test.t3_team')::uuid, current_setting('test.t3_actor')::uuid, 'admin',
   now() + interval '1 second');
INSERT INTO public.notifications (user_id, type, title)
VALUES (current_setting('test.t3_actor')::uuid, 'info', 'T3 actor fixture'),
       (current_setting('test.t3_peer')::uuid, 'info', 'T3 peer fixture');
INSERT INTO public.feature_flags (name, description, enabled)
VALUES ('t3-live-membership-test', 'Transactional T3 fixture', false);
INSERT INTO public.feature_flag_overrides (flag_name, account_id, enabled)
VALUES ('t3-live-membership-test', current_setting('test.t3_team')::uuid, true);
SELECT set_config('test.t3_notification_ids',
  (SELECT array_agg(id)::text FROM public.notifications
   WHERE user_id IN (current_setting('test.t3_actor')::uuid, current_setting('test.t3_peer')::uuid)), true);

SELECT set_config('request.jwt.claims',
  json_build_object('sub', current_setting('test.t3_actor'), 'role', 'authenticated')::text, true);
SET LOCAL role authenticated;
SELECT is(public.get_my_account_id(), current_setting('test.t3_team')::uuid,
  'the legacy lookup returns the newest own membership');
SELECT is(public.get_my_account_role(current_setting('test.t3_team')::uuid)::text, 'admin',
  'the role lookup returns the current team role');
SELECT is((SELECT count(*) FROM public.get_my_accounts()
  WHERE account_id = current_setting('test.t3_peer')::uuid), 0::bigint,
  'the account list excludes the peer personal account');
SELECT is(public.is_flag_enabled('t3-live-membership-test', current_setting('test.t3_team')::uuid),
  true, 'the current member can resolve their team override');
SELECT throws_ok($$
  SELECT public.is_flag_enabled('t3-live-membership-test', current_setting('test.t3_peer')::uuid)
$$, 'not_authorized', 'a team admin cannot resolve an override for the peer personal account');
SELECT public.mark_notifications_read(current_setting('test.t3_notification_ids')::uuid[]);
RESET role;

SELECT ok((SELECT read_at IS NOT NULL FROM public.notifications
  WHERE user_id = current_setting('test.t3_actor')::uuid AND title = 'T3 actor fixture'),
  'a mixed request marks the caller notification');
SELECT ok((SELECT read_at IS NULL FROM public.notifications
  WHERE user_id = current_setting('test.t3_peer')::uuid AND title = 'T3 peer fixture'),
  'a mixed request leaves the peer notification unread');

UPDATE public.accounts_memberships SET role = 'member'
WHERE account_id = current_setting('test.t3_team')::uuid
  AND user_id = current_setting('test.t3_actor')::uuid;
SET LOCAL role authenticated;
SELECT is(public.get_my_account_role(current_setting('test.t3_team')::uuid)::text, 'member',
  'the unchanged claims see the downgraded role');
RESET role;

DELETE FROM public.accounts_memberships
WHERE account_id = current_setting('test.t3_team')::uuid
  AND user_id = current_setting('test.t3_actor')::uuid;
SET LOCAL role authenticated;
SELECT is(public.get_my_account_role(current_setting('test.t3_team')::uuid)::text, NULL::text,
  'the unchanged claims receive no role after membership removal');
SELECT is((SELECT count(*) FROM public.get_my_accounts()
  WHERE account_id = current_setting('test.t3_team')::uuid), 0::bigint,
  'the account list removes the team from the same session');
SELECT is(public.get_my_account_id(), current_setting('test.t3_actor')::uuid,
  'the legacy lookup falls back to an account still owned by the caller');
SELECT throws_ok($$
  SELECT public.is_flag_enabled('t3-live-membership-test', current_setting('test.t3_team')::uuid)
$$, 'not_authorized', 'the unchanged claims can no longer resolve the former team override');
RESET role;

SELECT * FROM finish();
ROLLBACK;
