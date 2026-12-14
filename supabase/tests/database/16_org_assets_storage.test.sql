-- pgTAP: RLS de storage.objects para el bucket org-assets (F3-3H-2)
-- Run with: pnpm supa:test

BEGIN;
SELECT plan(14);

-- Seed: dos usuarios de la cuenta objetivo y un owner de otra cuenta.
INSERT INTO auth.users (id, email, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_confirmed_at, recovery_token, aud, role)
VALUES
  ('00000000-0000-0000-0000-000000002001', 'org-assets-owner@example.com',
   '{"given_name":"Owner","family_name":"User"}'::jsonb, now(), now(), '', now(), '',
   'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-000000002002', 'org-assets-member@example.com',
   '{"given_name":"Member","family_name":"User"}'::jsonb, now(), now(), '', now(), '',
   'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-000000002003', 'org-assets-external-owner@example.com',
   '{"given_name":"External","family_name":"Owner"}'::jsonb, now(), now(), '', now(), '',
   'authenticated', 'authenticated');

INSERT INTO public.accounts (id, type, name, slug, created_by)
VALUES
  ('00000000-0000-0000-0000-000000002100', 'team', 'Assets Org', 'assets-org',
   '00000000-0000-0000-0000-000000002001'),
  ('00000000-0000-0000-0000-000000009999', 'team', 'External Org', 'external-org',
   '00000000-0000-0000-0000-000000002003');

INSERT INTO public.accounts_memberships (account_id, user_id, role)
VALUES
  ('00000000-0000-0000-0000-000000002100', '00000000-0000-0000-0000-000000002001', 'owner'),
  ('00000000-0000-0000-0000-000000002100', '00000000-0000-0000-0000-000000002002', 'member'),
  ('00000000-0000-0000-0000-000000009999', '00000000-0000-0000-0000-000000002003', 'owner');

-- Owner puede subir a la carpeta de su propia cuenta
-- (RETURNING replica el comportamiento real de la Storage API — un INSERT
-- ... RETURNING * requiere una política de SELECT además de la de INSERT;
-- sin ella este statement fallaría con "violates row-level security policy"
-- aunque el INSERT en sí esté permitido — bug real detectado en producción)
SELECT set_config('request.jwt.claims',
  json_build_object('sub', '00000000-0000-0000-0000-000000002001', 'role', 'authenticated',
    'app_metadata', json_build_object(
      'account_id', '00000000-0000-0000-0000-000000002100', 'role', 'owner'))::text, true);
SET LOCAL role authenticated;
SELECT lives_ok(
  $$INSERT INTO storage.objects (bucket_id, name, owner)
    VALUES ('org-assets', '00000000-0000-0000-0000-000000002100/logo.png',
            '00000000-0000-0000-0000-000000002001')
    RETURNING id$$,
  'owner puede subir logo a la carpeta de su propia cuenta (con RETURNING, como hace la Storage API real)');
RESET role;

-- Owner puede LEER (SELECT) el objeto recién subido — sin esto, el
-- RETURNING de arriba fallaría (bug real: bucket público != política SELECT
-- innecesaria para RLS de Postgres, la lectura pública por URL no pasa por acá)
SELECT set_config('request.jwt.claims',
  json_build_object('sub', '00000000-0000-0000-0000-000000002001', 'role', 'authenticated',
    'app_metadata', json_build_object(
      'account_id', '00000000-0000-0000-0000-000000002100', 'role', 'owner'))::text, true);
SET LOCAL role authenticated;
SELECT is(
  (SELECT count(*)::int FROM storage.objects
   WHERE bucket_id = 'org-assets' AND name = '00000000-0000-0000-0000-000000002100/logo.png'),
  1, 'owner puede leer (SELECT) el objeto de su propia cuenta');
RESET role;

-- Member (no admin/owner) NO puede subir
SELECT set_config('request.jwt.claims',
  json_build_object('sub', '00000000-0000-0000-0000-000000002002', 'role', 'authenticated',
    'app_metadata', json_build_object(
      'account_id', '00000000-0000-0000-0000-000000002100', 'role', 'member'))::text, true);
SET LOCAL role authenticated;
SELECT throws_like(
  $$INSERT INTO storage.objects (bucket_id, name, owner)
    VALUES ('org-assets', '00000000-0000-0000-0000-000000002100/logo2.png',
            '00000000-0000-0000-0000-000000002002')$$,
  '%row-level security%',
  'member (no admin/owner) no puede subir logo');
RESET role;

-- Owner de OTRA cuenta no puede subir a esta carpeta ajena, incluso con un
-- JWT coherente para su propia cuenta: la policy debe verificar membership en
-- la cuenta codificada por el path, no el claim activo.
SELECT set_config('request.jwt.claims',
  json_build_object('sub', '00000000-0000-0000-0000-000000002003', 'role', 'authenticated',
    'app_metadata', json_build_object(
      'account_id', '00000000-0000-0000-0000-000000009999', 'role', 'owner'))::text, true);
SET LOCAL role authenticated;
SELECT throws_like(
  $$INSERT INTO storage.objects (bucket_id, name, owner)
    VALUES ('org-assets', '00000000-0000-0000-0000-000000002100/logo3.png',
            '00000000-0000-0000-0000-000000002003')$$,
  '%row-level security%',
  'owner de otra cuenta no puede subir a una carpeta ajena');
RESET role;

-- Owner puede borrar (DELETE) el archivo de su propia cuenta
-- (storage.protect_delete bloquea DELETE directo por SQL salvo este flag —
-- el flag no bypasea RLS, solo el trigger de protección de la Storage API)
SELECT set_config('storage.allow_delete_query', 'true', true);
SELECT set_config('request.jwt.claims',
  json_build_object('sub', '00000000-0000-0000-0000-000000002001', 'role', 'authenticated',
    'app_metadata', json_build_object(
      'account_id', '00000000-0000-0000-0000-000000002100', 'role', 'owner'))::text, true);
SET LOCAL role authenticated;
SELECT lives_ok(
  $$DELETE FROM storage.objects
    WHERE bucket_id = 'org-assets' AND name = '00000000-0000-0000-0000-000000002100/logo.png'$$,
  'owner puede borrar el logo de su propia cuenta');
RESET role;


-- Reuse the synthetic tenant and preserve the member JWT across role changes.
SELECT set_config('request.jwt.claims',
  json_build_object('sub', '00000000-0000-0000-0000-000000002002', 'role', 'authenticated',
    'app_metadata', json_build_object('role', 'member'))::text, true);
SET LOCAL role authenticated;
SELECT lives_ok(
  $$INSERT INTO storage.objects (bucket_id, name, owner_id)
    VALUES ('documents',
            '00000000-0000-0000-0000-000000002100/00000000-0000-0000-0000-000000002002/probe.txt',
            '00000000-0000-0000-0000-000000002002')
    RETURNING id$$,
  'member can upload to their own document path');
SELECT results_eq(
  $$UPDATE storage.objects SET metadata = '{"stage":"editor"}'
    WHERE bucket_id = 'documents' RETURNING 1$$, ARRAY[1],
  'member can update their own document before demotion');
SELECT throws_like(
  $$INSERT INTO storage.objects (bucket_id, name)
    VALUES ('documents', 'invalid-account/00000000-0000-0000-0000-000000002002/probe.txt')$$,
  '%row-level security%', 'invalid document tenant is denied by RLS');
RESET role;

UPDATE public.accounts_memberships SET role = 'viewer'
WHERE account_id = '00000000-0000-0000-0000-000000002100'
  AND user_id = '00000000-0000-0000-0000-000000002002';
SET LOCAL role authenticated;
SELECT results_eq(
  $$SELECT metadata->>'stage' FROM storage.objects WHERE bucket_id = 'documents'$$,
  ARRAY['editor'], 'demoted author can still read with the original claims');
SELECT is_empty(
  $$UPDATE storage.objects SET metadata = '{"stage":"viewer"}'
    WHERE bucket_id = 'documents' RETURNING id$$,
  'demoted author cannot update its own document with the original claims');
SELECT is_empty(
  $$DELETE FROM storage.objects WHERE bucket_id = 'documents' RETURNING id$$,
  'demoted author cannot delete its own document with the original claims');
RESET role;

DELETE FROM public.accounts_memberships
WHERE account_id = '00000000-0000-0000-0000-000000002100'
  AND user_id = '00000000-0000-0000-0000-000000002002';
SET LOCAL role authenticated;
SELECT is_empty(
  $$SELECT id FROM storage.objects WHERE bucket_id = 'documents'$$,
  'removed member cannot read documents with the original claims');
RESET role;

SELECT set_config('request.jwt.claims',
  json_build_object('sub', '00000000-0000-0000-0000-000000002001', 'role', 'authenticated')::text,
  true);
SET LOCAL role authenticated;
SELECT throws_like(
  $$INSERT INTO storage.objects (bucket_id, name)
    VALUES ('org-assets', 'invalid-account/logo.png')$$,
  '%row-level security%', 'invalid logo tenant is denied by RLS');
SELECT throws_like(
  $$INSERT INTO storage.objects (bucket_id, name)
    VALUES ('robot_configs', 'invalid-account/probe.xlsx')$$,
  '%row-level security%', 'invalid Robot tenant is denied by RLS');
RESET role;

SELECT * FROM finish();
ROLLBACK;
