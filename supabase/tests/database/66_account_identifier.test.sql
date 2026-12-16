-- pgTAP: el identificador público de la cuenta (slug) es su UUID, se asigna al
-- crearla y no cambia (O2.8 F1, 2026-12-16).
-- Run with: pnpm supa:test

BEGIN;
SELECT plan(8);

INSERT INTO auth.users (id, email, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_confirmed_at, recovery_token, aud, role)
VALUES
  ('00000000-0000-0000-0000-000000006601', 'identifier-owner@example.com',
   '{"given_name":"Ident","family_name":"Owner"}'::jsonb, now(), now(), '', now(), '',
   'authenticated', 'authenticated');

-- Cuenta personal creada por handle_new_profile
SELECT is(
  (SELECT slug FROM public.accounts WHERE id = '00000000-0000-0000-0000-000000006601'),
  '00000000-0000-0000-0000-000000006601',
  'la cuenta personal usa su UUID como identificador');

-- create_team asigna el UUID
SELECT set_config('request.jwt.claims',
  json_build_object('sub', '00000000-0000-0000-0000-000000006601', 'role', 'authenticated')::text, true);
SET LOCAL role authenticated;
CREATE TEMP TABLE created_team ON COMMIT DROP AS SELECT public.create_team('Equipo UUID') AS id;
RESET role;

SELECT is(
  (SELECT a.slug FROM public.accounts a JOIN created_team c ON c.id = a.id),
  (SELECT id::text FROM created_team),
  'create_team usa el UUID como identificador');

-- Un slug explícito al insertar se reemplaza por el UUID
INSERT INTO public.accounts (id, type, name, slug, created_by)
VALUES ('00000000-0000-0000-0000-000000006700', 'team', 'Ident Org', 'custom-slug',
        '00000000-0000-0000-0000-000000006601');

SELECT is(
  (SELECT slug FROM public.accounts WHERE id = '00000000-0000-0000-0000-000000006700'),
  '00000000-0000-0000-0000-000000006700',
  'un slug enviado al insertar se reemplaza por el UUID');

INSERT INTO public.accounts_memberships (account_id, user_id, role)
VALUES ('00000000-0000-0000-0000-000000006700', '00000000-0000-0000-0000-000000006601', 'admin');

-- El identificador no se puede cambiar
SELECT throws_like(
  $$UPDATE public.accounts SET slug = 'otro-slug'
    WHERE id = '00000000-0000-0000-0000-000000006700'$$,
  '%slug_immutable%', 'cambiar el identificador es rechazado');

SELECT lives_ok(
  $$UPDATE public.accounts SET name = 'Ident Org 2'
    WHERE id = '00000000-0000-0000-0000-000000006700'$$,
  'otras columnas se siguen actualizando');

-- update_account_info ya no recibe slug
SELECT hasnt_function('public', 'update_account_info',
  ARRAY['uuid', 'text', 'text', 'text', 'text'],
  'la firma anterior con p_slug ya no existe');

SELECT set_config('request.jwt.claims',
  json_build_object('sub', '00000000-0000-0000-0000-000000006601', 'role', 'authenticated')::text, true);
SET LOCAL role authenticated;
SELECT lives_ok(
  $$SELECT public.update_account_info('00000000-0000-0000-0000-000000006700',
      'Ident Org 3', 'https://example.com', 'Chile')$$,
  'update_account_info actualiza sin slug');
RESET role;

SELECT is(
  (SELECT slug FROM public.accounts WHERE id = '00000000-0000-0000-0000-000000006700'),
  '00000000-0000-0000-0000-000000006700',
  'el identificador se conserva tras actualizar la información');

SELECT * FROM finish();
ROLLBACK;
