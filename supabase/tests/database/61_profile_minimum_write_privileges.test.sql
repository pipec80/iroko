-- DB-01: profile writes through the authenticated RPC and consent writer.
BEGIN;
SELECT plan(17);

SELECT set_config('iroko_audit.actor', gen_random_uuid()::text, true);
SELECT set_config('iroko_audit.peer', gen_random_uuid()::text, true);
INSERT INTO auth.users (id, email, raw_user_meta_data, email_confirmed_at)
SELECT id, id::text || '@example.invalid', '{}'::jsonb, now()
FROM (VALUES (current_setting('iroko_audit.actor')::uuid),
             (current_setting('iroko_audit.peer')::uuid)) AS fixtures(id);

-- Seed an earlier timestamp before exercising the production trigger.
ALTER TABLE public.profiles DISABLE TRIGGER set_updated_at;
UPDATE public.profiles
SET updated_at = '2000-01-01 00:00:00+00', locale = 'es', given_name = 'Fixture'
WHERE id = current_setting('iroko_audit.actor')::uuid;
ALTER TABLE public.profiles ENABLE TRIGGER set_updated_at;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', json_build_object(
  'sub',current_setting('iroko_audit.actor'),'role','authenticated')::text,true);

SELECT is((public.update_my_profile(p_bio => 'Auditoria de perfil')).bio,
          'Auditoria de perfil', 'RPC devuelve la biografia propia editada');
SELECT is((SELECT bio FROM public.profiles WHERE id=auth.uid()),
          'Auditoria de perfil','Edicion persistida en la fila del actor');
SELECT is((SELECT given_name FROM public.profiles WHERE id = auth.uid()),
          'Fixture', 'Partial edit preserves omitted fields');
SELECT is((SELECT updated_at FROM public.profiles WHERE id = auth.uid()),
          now(), 'Profile update automatically advances updated_at');
SELECT is((public.update_my_profile(p_locale => 'en')).locale,
          'en', 'Locale can be changed independently');
SELECT is((public.update_my_profile(p_avatar_url => 'https://example.invalid/avatar.png')).avatar_url,
          'https://example.invalid/avatar.png', 'Avatar can be changed independently');
SELECT is((public.update_my_profile(p_bio => '')).bio,
          NULL::text, 'An empty value clears a nullable field');
SELECT is((public.update_my_profile(p_phone_number => '+56912345678')).phone_number,
          '+56912345678', 'A supplied phone is stored');
SELECT is((public.update_my_profile(p_locale => 'fr')).phone_number,
          '+56912345678', 'A locale-only update preserves the phone');
SELECT is((public.update_my_profile(p_avatar_url => 'avatars/fixture.png')).phone_number,
          '+56912345678', 'An avatar-only update preserves the phone');
SELECT is((public.update_my_profile(p_phone_number => NULL)).phone_number,
          '+56912345678', 'Explicit NULL preserves the phone');
SELECT is((public.update_my_profile(p_phone_number => '')).phone_number,
          NULL::text, 'An empty phone explicitly clears the value');
SELECT is((SELECT phone_number FROM public.profiles WHERE id = auth.uid()),
          NULL::text, 'The cleared phone is persisted as NULL');
UPDATE public.profiles SET analytics_consent=true WHERE id=auth.uid();
SELECT is((SELECT analytics_consent FROM public.profiles WHERE id=auth.uid()),
          true,'Permite otorgar consentimiento propio');
UPDATE public.profiles SET analytics_consent=false WHERE id=auth.uid();
SELECT is((SELECT analytics_consent FROM public.profiles WHERE id=auth.uid()),
          false,'Permite retirar consentimiento propio');
WITH touched AS (
  UPDATE public.profiles SET bio='Edicion no autorizada'
  WHERE id=current_setting('iroko_audit.peer')::uuid RETURNING id
)
SELECT is(count(*)::integer,0,'La edicion de biografia ajena afecta cero filas')
FROM touched;
RESET ROLE;
SELECT ok(EXISTS (SELECT 1 FROM public.profiles
  WHERE id=current_setting('iroko_audit.peer')::uuid AND bio IS NULL),
  'El segundo perfil conserva su valor inicial');
SELECT * FROM finish();
ROLLBACK;
