# Correos en el idioma de cada persona (IRO-35)

**Objetivo:** registro, recuperación, invitación, cambio de correo, avisos de seguridad, bienvenida y
plan activo llegan en es, en, pt o fr, según la persona que los recibe.

**Fuente:** IRO-35 en Linear; «Email Templates» y «Send Email Hook» de Supabase
(<https://supabase.com/docs/guides/auth/auth-email-templates>,
<https://supabase.com/docs/guides/auth/auth-hooks/send-email-hook>) y el código de Supabase Auth
v2.195.0, la versión del stack local.

## Vigencia

`grep -rn 'lang="es"' supabase/templates src/lib/email/templates` encuentra 17 archivos. Además, quien
se registra en `/en` queda con `profiles.locale = 'es'`.

## Ensayo en local

Con el correo de recuperación y siete personas: `en`, `pt`, `fr` y `es` reciben asunto y texto en su
idioma. Sin idioma, con un número o con HTML como idioma, el correo llega en español y el valor no se
imprime.

## Decisiones

- **Condicionales en las plantillas, no el hook.** Auth procesa asunto y cuerpo como plantillas y les
  pasa los metadatos de la persona. El hook reemplaza el SMTP: si la app no responde, no sale ningún
  correo de acceso. Tampoco agrega una clave ni un servicio.
- **`profiles.locale` manda.** Un disparador lo copia a `raw_user_meta_data.app_locale`, que es lo que
  Auth puede leer. La clave no se llama `locale` porque Auth escribe ese nombre con datos del proveedor.
- **Solo elige texto.** La persona puede editar sus metadatos: el valor se compara con la lista de
  idiomas, nunca se imprime ni decide permisos.
- **Sin idioma guardado:** español, el idioma por defecto.
- **Invitación:** idioma de la cuenta invitada; si no existe, el de quien invita.
- **Contacto:** sigue en español, porque lo recibe soporte.
- **Fuera de alcance:** SMS (apagados), marca desde un solo lugar (IRO-22) y los otros dos avisos de la
  campana, que no envían correo.

## Tareas

1. **Idioma en la base.** pgTAP `79_email_locale.test.sql`: el alta guarda `app_locale`; un valor
   inválido no impide el alta; cambiar el perfil actualiza Auth sin tocar otros metadatos; las
   funciones no quedan expuestas. Migración y espejo en `supabase/schemas/`.
2. **Idioma en el registro.** `signUp` envía `app_locale`. En la primera entrada, también con Google,
   `scheduleWelcomeEmail(supabase, user, locale)` guarda el idioma de la página.
3. **Plantillas de Auth.** `auth-templates.test.ts` resuelve cada plantilla y asunto en los 4 idiomas.
   Las 14 plantillas y los 12 asuntos usan condicionales; las claves y enlaces no cambian.
4. **Correos de la app.** Textos en `Emails` de `messages/*.json`; `lang`, enlaces y rol en el idioma
   de quien recibe.
5. **E2E.** `localized-emails.spec.ts`: registro, recuperación, invitación y cambio de correo en los 4
   idiomas, leídos en Mailpit.

## Aceptación

- Los cuatro correos llegan en los 4 idiomas en Mailpit.
- Pasan las pruebas E2E de correo, la suite completa, pgTAP, typecheck, lint y knip.
- Después de validar en local, la migración y las plantillas se aplican en Supabase Cloud, con
  autorización de Pipec del 2027-01-01.
