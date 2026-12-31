-- pgTAP: bucket limits apply to every write on storage.objects (IRO-31)
-- Run with: pnpm supa:test

BEGIN;
SELECT plan(23);

SELECT is_empty(
  $$SELECT id FROM storage.buckets WHERE public AND 'image/svg+xml' = ANY (allowed_mime_types)$$,
  'no public bucket accepts SVG');
SELECT is_empty(
  $$SELECT id FROM storage.buckets WHERE file_size_limit IS NULL OR allowed_mime_types IS NULL$$,
  'every bucket declares a size limit and its allowed types');
SELECT results_eq(
  $$SELECT id, file_size_limit, allowed_mime_types FROM storage.buckets
    WHERE id IN ('avatars', 'org-assets', 'robot_configs') ORDER BY id$$,
  $$VALUES
    ('avatars', 2097152::bigint, ARRAY['image/png', 'image/jpeg', 'image/webp']),
    ('org-assets', 5242880::bigint, ARRAY['image/png', 'image/jpeg', 'image/webp']),
    ('robot_configs', 4194304::bigint,
      ARRAY['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'])$$,
  'buckets keep the limits the app relies on');

SELECT is(
  (SELECT string_agg(concat_ws(' ', policyname, permissive, cmd, roles::text), ', ' ORDER BY policyname)
   FROM pg_policies
   WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname LIKE 'storage_limits_%'),
  'storage_limits_insert RESTRICTIVE INSERT {authenticated}, storage_limits_update RESTRICTIVE UPDATE {authenticated}',
  'inserts and updates are both limited, on top of the ownership policies');
SELECT has_function('private', 'storage_object_within_limits', ARRAY['text', 'jsonb']);
SELECT is(
  (SELECT count(*)::int FROM pg_proc p,
     LATERAL aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
   WHERE p.proname = 'storage_object_within_limits' AND a.privilege_type = 'EXECUTE'
     AND a.grantee NOT IN ('postgres'::regrole, 'authenticated'::regrole)),
  0, 'only authenticated can execute the limit check');

INSERT INTO auth.users (id, email, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_confirmed_at, recovery_token, aud, role)
VALUES ('00000000-0000-0000-0000-000000007801', 'storage-limits@example.com',
  '{"given_name":"Storage","family_name":"Limits"}'::jsonb, now(), now(), '', now(), '',
  'authenticated', 'authenticated');

SELECT set_config('request.jwt.claims', json_build_object(
  'sub', '00000000-0000-0000-0000-000000007801', 'role', 'authenticated', 'aal', 'aal1')::text, true);
SET LOCAL role authenticated;

CREATE FUNCTION pg_temp.put(bucket text, file text, metadata jsonb) RETURNS void
LANGUAGE sql AS $$
  INSERT INTO storage.objects (bucket_id, name, metadata)
  VALUES (bucket, '00000000-0000-0000-0000-000000007801/' || file, metadata);
$$;

SELECT lives_ok(
  $$SELECT pg_temp.put('avatars', 'ok.png', '{"mimetype":"image/png","size":2097152}')$$,
  'an allowed type at the exact size limit is accepted');
SELECT lives_ok(
  $$SELECT pg_temp.put('avatars', 'plain.png', NULL)$$,
  'a write without metadata is left to the Storage API checks');
SELECT lives_ok(
  $$SELECT pg_temp.put('avatars', 'signed.png', '{"mimetype":"application/json","contentLength":2}')$$,
  'signing an upload is accepted: that type belongs to the request, not to the file');
SELECT lives_ok(
  $$SELECT pg_temp.put('documents', '00000000-0000-0000-0000-000000007801/note.txt',
      '{"mimetype":"text/plain","size":10}')$$,
  'a document type is accepted in the documents bucket');
SELECT lives_ok(
  $$SELECT pg_temp.put('documents', '00000000-0000-0000-0000-000000007801/large.png',
      '{"mimetype":"image/png","size":2097153}')$$,
  'an image above the avatar limit is accepted in the documents bucket');

SELECT throws_ok(
  $$SELECT pg_temp.put('avatars', 'a.svg', '{"mimetype":"image/svg+xml","size":10}')$$,
  '42501', 'new row violates row-level security policy "storage_limits_insert" for table "objects"',
  'SVG is refused in avatars');
SELECT throws_ok(
  $$SELECT pg_temp.put('avatars', 'b.svg', '{"mimetype":"IMAGE/SVG+XML","size":10}')$$,
  '42501', 'new row violates row-level security policy "storage_limits_insert" for table "objects"',
  'SVG is refused whatever its letter case');
SELECT throws_ok(
  $$SELECT pg_temp.put('org-assets', 'a.svg', '{"mimetype":"image/svg+xml","size":10}')$$,
  '42501', 'new row violates row-level security policy "storage_limits_insert" for table "objects"',
  'SVG is refused in org-assets');
SELECT throws_ok(
  $$SELECT pg_temp.put('documents', '00000000-0000-0000-0000-000000007801/a.svg',
      '{"mimetype":"image/svg+xml","size":10}')$$,
  '42501', 'new row violates row-level security policy "storage_limits_insert" for table "objects"',
  'SVG is refused in documents');
SELECT throws_ok(
  $$SELECT pg_temp.put('avatars', 'untyped', '{"size":10}')$$,
  '42501', 'new row violates row-level security policy "storage_limits_insert" for table "objects"',
  'a stored file must declare its type');
SELECT throws_ok(
  $$SELECT pg_temp.put('robot_configs', 'a.html', '{"mimetype":"text/html","size":10}')$$,
  '42501', 'new row violates row-level security policy "storage_limits_insert" for table "objects"',
  'robot_configs only accepts spreadsheets');
SELECT throws_ok(
  $$SELECT pg_temp.put('avatars', 'big.png', '{"mimetype":"image/png","size":2097153}')$$,
  '42501', 'new row violates row-level security policy "storage_limits_insert" for table "objects"',
  'one byte above the limit is refused');

SELECT throws_ok(
  $$UPDATE storage.objects SET metadata = '{"mimetype":"image/svg+xml","size":10}'
    WHERE bucket_id = 'avatars' AND name LIKE '%7801/ok.png'$$,
  '42501', 'new row violates row-level security policy "storage_limits_update" for table "objects"',
  'an existing image cannot be relabelled as SVG');
SELECT throws_ok(
  $$UPDATE storage.objects SET bucket_id = 'avatars'
    WHERE bucket_id = 'documents' AND name LIKE '%7801/note.txt'$$,
  '42501', 'new row violates row-level security policy "storage_limits_update" for table "objects"',
  'moving a file applies the types of the destination bucket');
SELECT throws_ok(
  $$UPDATE storage.objects SET bucket_id = 'avatars'
    WHERE bucket_id = 'documents' AND name LIKE '%7801/large.png'$$,
  '42501', 'new row violates row-level security policy "storage_limits_update" for table "objects"',
  'moving a file applies the size limit of the destination bucket');

WITH renamed AS (
  UPDATE storage.objects SET name = '00000000-0000-0000-0000-000000007801/renamed.png'
  WHERE bucket_id = 'avatars' AND name LIKE '%7801/ok.png' RETURNING 1)
SELECT is((SELECT count(*)::int FROM renamed), 1, 'a valid file can still be renamed');
SELECT throws_ok(
  $$INSERT INTO storage.objects (bucket_id, name, metadata)
    VALUES ('avatars', '00000000-0000-0000-0000-000000007802/x.png', '{"mimetype":"image/png","size":1}')$$,
  '42501', NULL, 'the limits do not open the folder of another person');

RESET role;
SELECT * FROM finish();
ROLLBACK;
