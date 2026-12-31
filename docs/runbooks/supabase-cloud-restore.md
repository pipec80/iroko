# Restaurar o igualar un proyecto Supabase Cloud

Fecha: 2026-12-15 (CLI 3.6.0). Propósito: dejar el proyecto Cloud `iroko` con el mismo esquema y la misma configuración después
de un reset, o al crear un proyecto nuevo, usando solo los archivos del repo y
sin configurar nada en el Dashboard de Supabase.

Toda escritura en Cloud la ejecuta el propietario desde su PowerShell, con
autorización explícita para cada paso. Claude no lee, imprime ni pega
secretos.

| Proyecto | Ref                    | Perfil en `config.toml` | Origen de la app          |
| -------- | ---------------------- | ----------------------- | ------------------------- |
| iroko    | `rgrxlygtmvavqzkjyywg` | `[remotes.iroko]`       | `https://www.chelipe.com` |

Pasar siempre `--remote=<ref>` explícito: `supabase/.temp` del repo está
enlazado a producción.

### Usar un proyecto propio

Los datos del proyecto están solo en los bloques `[remotes.iroko*]` de
`supabase/config.toml`; el script los lee de ahí. Para otro proyecto, cambia en
esos bloques:

1. el nombre `iroko` en todos los encabezados: es el valor de `--target`;
2. `project_id` y `project_url`, con la referencia de tu proyecto;
3. `webhook_worker_url` y `billing_worker_url`, con el dominio de tu app;
4. `site_url` y `additional_redirect_urls`;
5. `admin_email` (remitente de los correos) y `sender_name`;
6. los nombres dentro de `env(...)`, si quieres otros. Los secretos van siempre
   en la shell, nunca en el archivo.

Los valores que no son secretos van escritos y no como `env(...)`: así
`config diff` los muestra y un `config push` sin variables cargadas no los
reemplaza por un texto sin resolver. Comprueba el resultado con `--dry-run`, que
no escribe nada.

## Qué está como código y qué no

| Elemento                                                                                                                       | Fuente                                                         | Cómo se aplica                          |
| ------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------- | --------------------------------------- |
| Esquema, RLS, funciones, cron jobs de migraciones                                                                              | `supabase/migrations/`                                         | script, paso `db`                       |
| Secretos de Vault                                                                                                              | `[remotes.*.db.vault]` en `config.toml`                        | script, paso `db` (`db push`)           |
| Buckets de Storage                                                                                                             | `[storage.buckets.*]`                                          | script, paso `buckets`                  |
| Edge Function `process-email-queue` (`verify_jwt = false`)                                                                     | `supabase/functions/` + `[functions.*]`                        | script, paso `functions`                |
| Secretos de la Edge Function: `CRON_SECRET`, `RESEND_API_KEY`, `FROM_EMAIL`                                                    | variables de la shell; remitente en `config.toml`              | script, paso `secrets`                  |
| Auth (URLs, captcha, SMTP, plantillas, notificaciones, MFA, contraseñas, rate limits, hook, Google), API, pooler, SSL, Storage | `config.toml` base + `[remotes.*]`                             | script, paso `config`                   |
| Overrides de Postgres sin clave en `config.toml` (`log_connections`, `log_disconnections`)                                     | `scripts/supabase-cloud-bootstrap.mjs`                         | script, paso `postgres`                 |
| Cron jobs de billing (`billing-recovery-worker`, `billing-reconciliation-worker`)                                              | [billing-reconciliation.md](billing-reconciliation.md)         | A mano, por etapas (decisión operativa) |
| Audit logs de Auth (Authentication → Audit Logs → Settings)                                                                    | Dashboard; sin clave en `config.toml` ni comando en la CLI 3.6 | A mano `[NO VERIFICADO: API]`           |
| Redirect URI de Google para el proyecto                                                                                        | Google Cloud Console                                           | A mano, una vez por proyecto            |
| Variables de la app                                                                                                            | Vercel                                                         | `vercel env`                            |

Vault: producción lleva `project_url`, `email_worker_secret`,
`webhook_worker_url`, `webhook_worker_secret`, `billing_worker_url` y
`billing_reconciliation_secret`. El proyecto QA `iroko-qa` se retiró el
16-12-2026 (decisión O2.0): Preview usa este mismo backend. Las URL
están escritas en `config.toml`; los secretos son `env(...)`. Un `env(...)` sin
valor en la shell se omite y no borra el secreto existente.

`supabase/seed.sql` escribe valores locales en Vault y nunca se ejecuta en
Cloud: el script no siembra datos.

## Procedimiento

### 1. Variables de la app para OTP por correo (antes de todo)

Las plantillas `supabase/templates/otp/*` envían el alta solo con código. Si
la app no tiene el flag, el usuario recibe un código que no puede usar. Por
eso el flag va primero, en el entorno de Vercel del proyecto:

- `AUTH_EMAIL_OTP_ENABLED=true`
- `AUTH_EMAIL_OTP_COOKIE_SECRET`: 64 caracteres hex nuevos, distintos por
  entorno.
- `AUTH_MAGIC_LINK_ENABLED` sigue en `false`.

Redeploy y después el paso 2.

### 2. Cargar los secretos en la shell

Sin escribirlos en archivos:

| Variable                                   | iroko | Uso                                           |
| ------------------------------------------ | ----- | --------------------------------------------- |
| `GOOGLE_CLIENT_ID`                         | sí    | Auth Google                                   |
| `SUPABASE_AUTH_CAPTCHA_SECRET`             | sí    | Turnstile (mismo widget)                      |
| `SUPABASE_AUTH_EXTERNAL_GOOGLE_SECRET`     | sí    | Auth Google (mismo cliente OAuth)             |
| `IROKO_PROD_RESEND_SMTP_PASS`              | sí    | SMTP de Auth y `RESEND_API_KEY` de la función |
| `IROKO_PROD_EMAIL_WORKER_SECRET`           | sí    | Vault `email_worker_secret` y `CRON_SECRET`   |
| `IROKO_PROD_WEBHOOK_WORKER_SECRET`         | sí    | Vault `webhook_worker_secret`                 |
| `IROKO_PROD_BILLING_RECONCILIATION_SECRET` | sí    | Vault `billing_reconciliation_secret`         |

```powershell
$env:IROKO_PROD_RESEND_SMTP_PASS = Read-Host -MaskInput 'Resend iroko'
```

La CLI aplica toda variable `SUPABASE_<RUTA>` de la shell por encima de los
bloques `[remotes.*]`. Por eso solo los valores compartidos entre proyectos
llevan ese prefijo; los propios de cada proyecto usan `IROKO_<ENTORNO>_*`.

Los secretos de webhooks y billing deben coincidir con `WEBHOOK_WORKER_SECRET`
y `BILLING_RECONCILIATION_SECRET` de Vercel (ver
[webhook-safe-delivery.md](webhook-safe-delivery.md) y
[billing-reconciliation.md](billing-reconciliation.md)).

De dónde salen los tres secretos de Vault: no los emite ningún proveedor; son
valores aleatorios propios. Cada uno tiene un par que debe coincidir:

| Variable de la shell                       | Vault                           | Par                                       |
| ------------------------------------------ | ------------------------------- | ----------------------------------------- |
| `IROKO_PROD_EMAIL_WORKER_SECRET`           | `email_worker_secret`           | `CRON_SECRET` de `process-email-queue`    |
| `IROKO_PROD_WEBHOOK_WORKER_SECRET`         | `webhook_worker_secret`         | `WEBHOOK_WORKER_SECRET` en Vercel         |
| `IROKO_PROD_BILLING_RECONCILIATION_SECRET` | `billing_reconciliation_secret` | `BILLING_RECONCILIATION_SECRET` en Vercel |

Antes de un reset, copiarlos desde Dashboard → Integrations → Vault: el reset
borra la base y Vercel los guarda como sensibles, sin lectura posterior. Si se
pierden, generar valores nuevos con
`node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` y
escribirlos en los dos lugares de su fila (la función, con el paso `secrets`).

Un reset solo de la base no borra Auth, la Edge Function ni sus secretos: basta
`--steps=db,buckets` con esas tres variables. Las URL de Vault salen de
`[remotes.iroko.db.vault]`; editarlas en el Dashboard no sirve, porque el
siguiente `db push` las reescribe.

### 3. Ejecutar el script

```powershell
pnpm supa:cloud:bootstrap --target=iroko --dry-run
pnpm supa:cloud:bootstrap --target=iroko
```

`--dry-run` lista los comandos y las variables que faltan, sin tocar nada.
Sin él, el script corre en orden `db → buckets → functions → secrets →
config → postgres`; cada paso remoto pide confirmación en la CLI. Para repetir
solo algunos: `--steps=config,postgres`.

Notas por paso:

- **db:** `supabase db push --remote=<ref>` aplica migraciones y Vault. Para
  una instalación limpia, usar un proyecto Free nuevo y revisar primero
  `supabase db push --remote=<ref> --skip-vault --dry-run`. Las migraciones
  crean `pg_net` en `extensions` y conservan la extensión si ya está ahí.
  Las instalaciones nuevas omiten `pg_partman`. En el proyecto existente
  `iroko`, el reset remoto de la CLI intenta borrar extensiones administradas
  y falla con `must be owner of extension pg_partman` (sin cambios: la CLI
  revierte la transacción). Para reconstruir ese proyecto desde cero, sin
  respaldos, en este orden:

  ```powershell
  supabase storage rm --remote --experimental -r ss:///avatars/ ss:///org-assets/ ss:///documents/ ss:///robot_configs/
  supabase db query --remote -f scripts/supabase-cloud-reset.sql
  supabase db push --remote
  supabase seed buckets --remote
  ```

  `scripts/supabase-cloud-reset.sql` es el borrado de la CLI conservando
  `pg_partman` y quitando las tablas de colas que `pgmq` deja en su esquema.
  Vacía `auth` (usuarios, sesiones, MFA); Vault y cron se recrean con el push.
  `robot_configs` lo crea una migración, no `seed buckets`. Verificado en
  `iroko` el 2026-12-16: 203 migraciones, 0 usuarios, 4 buckets, 10 cron.

- **secrets:** escribe un `edge.env` temporal fuera del repo y lo borra al
  terminar, haya error o no.
- **config:** muestra `config diff` y después `config push`. Sin la
  contraseña SMTP, Auth rechaza el push completo con `Custom SMTP required to
configure SMTP_SENDER_NAME or RATE_LIMIT_EMAIL_SENT`; API, base y SSL se
  aplican antes que Auth.
- **postgres:** `log_connections` y `log_disconnections` en `true`, como
  producción. Puede reiniciar la base.

Verificar después:

```powershell
supabase migration list --remote=<ref>
supabase config diff --remote=<ref>
```

El `config diff` final debe quedar vacío. No basta para los correos: la CLI 3.6
compara el asunto, pero no el HTML (medido el 2026-12-22), y no avisa ni cuando
falta el archivo. Para comparar el HTML sin escribir nada:

```bash
supabase config push --remote </dev/null
```

Sin `--yes`, muestra el plan y se detiene. Los textos distintos aparecen como
`auth.email.*.content`. Leer el plan completo antes de confirmar: publica las
plantillas de la rama actual, así que hay que partir de `main`. Una clave sin
cargar figura como `will not be pushed` y Cloud conserva la suya.

Diferencias intencionales que el primer push de producción cambia
(2026-12-15): asuntos de plantillas con tildes, `enable_manual_linking` de
`true` a `false`, `rate_limit.email_sent` de 2 a 30 por hora y la política de
contraseñas (mínimo de 6 a 10, con minúscula, mayúscula y número). La política
solo se exige al crear o cambiar una contraseña.

### 4. Pasos fuera de Supabase

1. Authentication → Audit Logs → Settings: igual que producción. Es el único
   ajuste de Supabase que sigue en el Dashboard.
2. Google Cloud Console: Redirect URI `https://<ref>.supabase.co/auth/v1/callback`.
3. Solo producción: cron jobs de billing según su runbook.

### 5. Verificación

- Alta nueva: el correo trae un código de 8 dígitos y la pantalla lo acepta.
- Una contraseña de menos de 10 caracteres, o sin mayúscula, minúscula y
  número, falla con `weak_password`.
- Acceso por código con una cuenta confirmada.
- MFA TOTP: inscribir y entrar con contraseña + código.
- `select * from private.email_worker_health()` responde 2xx reciente.

## Al actualizar la CLI

Correr `supabase config diff` en los dos proyectos. La base declara
`[auth.passkey]` y `[auth.webauthn]` con `rp_id = "localhost"` para pruebas
locales; la CLI 3.6 no los gestiona en Cloud. Si una versión nueva empieza a
mostrarlos en el diff, agregar `enabled = false` en los dos bloques remotos
antes del push.

El CI fija la CLI 3.6.0. `auth.email.enabled = true` habilita el proveedor de
correo y `auth.sms.enabled = false` mantiene deshabilitado el proveedor
telefónico. La clave global `auth.enable_signup` controla el registro. El OTP
de correo requiere, además, las plantillas del perfil remoto y el flag de la
aplicación descrito en el paso 1.

## Reversión de OTP por correo

Quitar las dos líneas `content_path` de `otp/` del bloque `[remotes.*]`, hacer
`config push` y poner `AUTH_EMAIL_OTP_ENABLED=false` en Vercel. Ver
[AUTH-01](../audits/2026-12-01-iroko-auth-01-email-otp.md).

## Métodos aún apagados

SMS (AUTH-05), MFA por teléfono (AUTH-04), passkeys (AUTH-03) y SAML (AUTH-06)
siguen apagados en Cloud. Cloud Free no incluye MFA telefónico ni SAML de
aplicación. Para el login por SMS, `auth.sms.template` solo aplica con
`[auth.sms.twilio]`; Twilio Verify usa el texto de su propio servicio.
