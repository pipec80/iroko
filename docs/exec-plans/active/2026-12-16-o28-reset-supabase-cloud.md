# O2.8 · Reset limpio de Supabase Cloud `iroko` y config push

Estado: reset ejecutado el 2026-12-16 con autorización del propietario
(sin respaldos, por decisión suya). Limpieza, replay de 203 migraciones y
buckets verificados por SQL de solo lectura. Pendiente: config push y la
verificación funcional en www.chelipe.com. El paso de respaldo quedó
descartado: los entornos son de prueba.
Fila de la planilla: A2 («Nube · Pasada limpia»).

## Objetivo

Dejar `iroko` (`rgrxlygtmvavqzkjyywg`) como una instalación nueva, construida
solo con el repo de `main` (`69ae159`), para repetir la pasada de QA desde
cero: registro con un correo nuevo, organizaciones, invitaciones y datos.

## Estado actual (lectura 16-12)

- 203 migraciones aplicadas, al día con `main`.
- 1 usuario, 2 cuentas y 10 objetos en Storage: solo datos de prueba.
- 6 secretos de Vault, 4 buckets y 10 trabajos de cron.
- `pg_partman` sigue instalado con dueño `supabase_admin`. Solo el soporte de
  Supabase puede quitarlo, y `supabase db reset --remote` intenta borrarlo y
  falla con `must be owner of extension pg_partman`. La CLI 3.6.0 no tiene
  modo de prueba para el reset.
- `config diff`: `rate_limit.email_sent` 2 → 30, asunto del correo de cambio
  de email, y `track_commit_timestamp` solo local.

## Enfoque

En lugar del reset de la CLI, una limpieza revisada y versionada que hace lo
mismo pero conserva todas las extensiones administradas, incluida
`pg_partman`. Después, el replay normal de migraciones con `db push`. Es el
procedimiento que funcionó el 15-12, convertido en script reproducible.

## Pasos

1. **Script de limpieza (código, sin tocar la nube).**
   `scripts/supabase-cloud-reset.sql`: el bloque de borrado de la CLI de
   Supabase, con `pg_partman` en la lista de extensiones que se conservan.
   Borra los esquemas de la app y sus objetos, y vacía
   `supabase_migrations.schema_migrations`. No toca `auth`, `storage`,
   `vault`, `cron`, `extensions` ni las extensiones administradas.
   Se prueba en el Supabase local con la sesión de `cli_login_postgres`
   (`search_path` sin `extensions`) y después `supabase db push` contra local.
   Va en un PR con el runbook actualizado.
2. **Respaldo (solo lectura).** `supabase db dump` de esquema y datos a una
   carpeta fuera del repo. Son datos de prueba; sirve como referencia.
3. **Datos fuera del esquema (con autorización).**
   - Vaciar los 4 buckets desde el Dashboard (el propietario). La API de
     Storage no permite borrar objetos con SQL.
   - `delete from auth.users`: borra el único usuario con sus identidades,
     sesiones y factores MFA. El propietario se vuelve a registrar en el
     flujo 1.
4. **Limpieza (con autorización).** Ejecutar el script del paso 1 en `iroko`.
5. **Replay.** `supabase db push --remote --dry-run`, revisar que lista las
   203 migraciones, y luego `supabase db push --remote`. Recrea Vault (desde
   `config.toml`), cron, colas y funciones.
6. **Buckets.** `supabase seed buckets --remote`.
7. **Config push (con autorización).** `pnpm supa:cloud:bootstrap
--target=iroko --steps=config,postgres --dry-run`, que muestra las
   variables faltantes sin valores. El propietario carga los secretos con
   `Read-Host -MaskInput`. Después el paso real. Puede reiniciar la base.
8. **Verificación.**
   - `supabase migration list --remote` al día y `supabase config diff` vacío.
   - SQL de solo lectura: extensiones, Vault por nombre, 4 buckets, 10 cron,
     0 usuarios.
   - `private.email_worker_health()` con respuesta 2xx reciente.
   - En www.chelipe.com: registro con correo nuevo y código de 8 dígitos,
     contraseña débil rechazada, acceso con OTP y MFA TOTP.

## Fuera de alcance

- Quitar `pg_partman` (requiere soporte de Supabase).
- Variables de Vercel, Edge Functions y sus secretos: no cambian con el reset.
- Mercado Pago: no se toca.

## Reversión

Son datos de prueba y `iroko` está acordado como recreable. Si el replay falla
a mitad, se corrige la migración y se repite desde el paso 4. El volcado del
paso 2 queda como referencia, no como restauración.

## Paradas obligatorias

Cada paso con autorización (3, 4, 5, 7) se ejecuta solo con el OK del
propietario para ese paso. Ningún secreto se imprime ni se guarda en el repo.
