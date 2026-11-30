-- Auditoría local DB-01. Usar el harness atestado indicado en el informe.
BEGIN;
SELECT plan(6);

SELECT set_config('iroko_audit.actor', gen_random_uuid()::text, true);
SELECT set_config('iroko_audit.peer', gen_random_uuid()::text, true);
INSERT INTO auth.users (id, email, raw_user_meta_data, email_confirmed_at)
SELECT id, id::text || '@example.invalid', '{}'::jsonb, now()
FROM (VALUES (current_setting('iroko_audit.actor')::uuid),
             (current_setting('iroko_audit.peer')::uuid)) AS fixtures(id);

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', json_build_object(
  'sub',current_setting('iroko_audit.actor'),'role','authenticated')::text,true);

SELECT is((public.update_my_profile(p_bio => 'Auditoria de perfil')).bio,
          'Auditoria de perfil', 'RPC devuelve la biografia propia editada');
SELECT is((SELECT bio FROM public.profiles WHERE id=auth.uid()),
          'Auditoria de perfil','Edicion persistida en la fila del actor');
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
