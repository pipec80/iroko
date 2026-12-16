# Entorno QA en `https://preview.chelipe.com`

Fecha: 01-12-2026, America/Santiago. Estado: **descartado el 16-12-2026**
(decisión O2.0 del propietario): no se crea `iroko-qa`, porque el plan Free
pausa proyectos inactivos y el flujo es local → nube. `preview.chelipe.com`
quedó asignado a la rama `staging` del mismo proyecto Vercel, con el backend
`iroko`. Se conserva como historial. Era: **propuesta, pendiente de
aprobación**. Este documento no autoriza ninguna escritura externa. Cada paso
marcado como **Externo** necesita un «sí» explícito del propietario para ese
paso, en el chat, antes de ejecutarlo.

Relacionado: [plan de dominio personalizado](2026-11-30-dominio-personalizado-iroko.md)
(fase G y decisión D-06), [runbook de dominio](../../runbooks/custom-domain-onboarding.md),
[runbook de la cola de correo](../../runbooks/email-queue.md) y
[aceptación Cloud](../../runbooks/mvp-cloud-acceptance.md).

## Objetivo

Separar QA de producción usando solo planes gratuitos:

| Entorno     | App (Vercel `iroko`)                             | Backend                                 |
| ----------- | ------------------------------------------------ | --------------------------------------- |
| Development | `localhost:3000`                                 | Stack local `saas-boilerplate`          |
| Preview/QA  | Rama `staging` → `https://preview.chelipe.com`   | Supabase Free nuevo `iroko-qa`          |
| Production  | `main` → `https://www.chelipe.com` (sin cambios) | Supabase `iroko` `rgrxlygtmvavqzkjyywg` |

**Hecho cuando:** el plan está aprobado; `https://preview.chelipe.com` responde
con el deploy de `staging`; con el Supabase QA se verificaron el login, el
reset de contraseña y un correo de la cola; producción no tuvo cambios
(mismas variables, Auth, Vault, DNS de `www` y apex, y el mismo deployment
servido); y la documentación quedó actualizada (este plan, `current-state.md`
y los runbooks afectados).

## Estado verificado hoy (solo lectura)

| Proveedor   | Evidencia (01-12-2026)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Supabase    | Organización `pipec80labs` (`woekmxaaezehxymnhsdv`) con un solo proyecto, `iroko` (`us-east-2`). `get_cost` de un proyecto nuevo en esa organización: **0 USD/mes**. El plan Free admite dos proyectos activos, así que QA ocupa el segundo cupo.                                                                                                                                                                                                                                                                    |
| Vercel      | Plan Hobby. `ssoProtection.deploymentType = "preview"`: Vercel Authentication protege todos los Preview, también un dominio asignado a una rama. Hay un bypass de automatización. La rama de producción es `main`. Dominios: apex con 308 a www, www y el alias. Ninguno está asignado a una rama.                                                                                                                                                                                                                   |
| Vercel env  | **La integración Supabase↔Vercel gestiona 16 variables** (`POSTGRES_*`, `SUPABASE_*`, `NEXT_PUBLIC_SUPABASE_*`; tienen `configurationId`). Cada una es una sola entrada compartida por Production y Preview (y Development cuando no es secreta). Cambiar el target de esas entradas tocaría la misma entrada que usa producción. Preview también comparte con producción `MERCADOPAGO_*`, `BILLING_DEFAULT_PROVIDER`, `SUPABASE_AUTH_*`, Sentry y PostHog. `SITE_URL` de Preview es `sensitive` y no se puede leer. |
| Código      | La app solo lee `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` y `SUPABASE_SECRET_KEY`. No lee `POSTGRES_*`, `SUPABASE_SERVICE_ROLE_KEY` ni `SUPABASE_JWT_SECRET`. Sentry ya usa `environment = VERCEL_ENV` y PostHog registra `environment` con `NEXT_PUBLIC_VERCEL_ENV` (expuesta, porque `autoExposeSystemEnvs = true`).                                                                                                                                                                      |
| Supabase DB | El cron `process-email-queue` llama a la Edge Function con `private.project_url()` y `X-Cron-Secret` desde Vault, sin pasar por Vercel. `process_webhook_deliveries` termina sin hacer nada si falta `webhook_worker_url`. `invoke_billing_worker` existe, pero ninguna migración lo programa. **Ninguno de los dos workers envía `x-vercel-protection-bypass`.**                                                                                                                                                    |
| Edge        | `process-email-queue` es autocontenida (no importa nada de `src/`), `verify_jwt = false` y lee `SUPABASE_DB_URL` (automática), `RESEND_API_KEY`, `FROM_EMAIL` y `CRON_SECRET`.                                                                                                                                                                                                                                                                                                                                       |
| Cloudflare  | Zona `chelipe.com`: apex y www CNAME a Vercel en DNS only, y los registros de Resend/DMARC. No existe `preview`.                                                                                                                                                                                                                                                                                                                                                                                                     |
| GitHub      | El entorno `preview` existe con 16 secretos y sin variables ni reglas de protección. **Ningún workflow lo usa**: las tres aceptaciones Cloud usan `environment: production` y fijan `project-a89lv` y `rgrxlygtmvavqzkjyywg` en el YAML, en los specs y en los scripts.                                                                                                                                                                                                                                              |
| Resend      | Dominio `chelipe.com` verificado (plan de dominio). La cuenta Free (100 correos/día) la comparten producción y QA.                                                                                                                                                                                                                                                                                                                                                                                                   |

## Decisiones del propietario (con recomendación)

| ID     | Decisión                                                       | Recomendación                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------ | -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D-QA-1 | Cómo separar las variables de Preview.                         | **Overrides por rama `staging`** (`vercel env add NOMBRE preview staging`). No se tocan las entradas de la integración ni las de producción. Las variables que la app usa reciben valores QA. Las que no usa (`POSTGRES_*`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_JWT_SECRET`, etc.) se neutralizan con el valor `qa-not-used`, así el deploy de QA no contiene credenciales de producción. Los Preview de otras ramas siguen como hoy (backend de producción); moverlos a QA exige desacoplar la integración y queda como decisión aparte. |
| D-QA-2 | Billing en QA.                                                 | **Desactivado en la primera etapa**: `BILLING_DEFAULT_PROVIDER=mock` y `ALLOW_MOCK_BILLING=true` solo para `staging`, con `MERCADOPAGO_*` neutralizadas. El checkout mock no emite tokens en hosting (`isMockBillingAllowed` exige loopback), así que el billing de QA queda visible pero inerte. Mercado Pago sandbox en QA necesita que la `notification_url` lleve el bypass y es trabajo de la fase F/011.                                                                                                                               |
| D-QA-3 | `billing_worker_url` y `webhook_worker_url` en el Vault de QA. | **No crearlos por ahora.** Con Deployment Protection, el host QA responde 401 a `pg_net`, porque ninguna función envía el bypass. Sin esas URL, el worker de webhooks no hace nada y el de billing no está programado. Activarlos requiere una migración que lea el bypass desde Vault y lo envíe en el header, más su espejo en `supabase/schemas` y pgTAP. Va en un PR propio si QA necesita probar workers. Vault QA: solo `project_url` y `email_worker_secret`.                                                                         |
| D-QA-4 | Regla de `noindex` en el código.                               | El encargo pide `VERCEL_ENV !== 'production'`. Fuera de Vercel `VERCEL_ENV` no existe, así que esa regla marcaría `noindex` en una instalación independiente en producción. Propuesta: `noindex` si `VERCEL_ENV` está definida y no es `production`, además de la regla actual por host.                                                                                                                                                                                                                                                     |
| D-QA-5 | Desde qué rama nace `staging`.                                 | Desde la punta de esta rama, que incluye `feat/custom-domain-seo-origin`. Así QA valida en un host real el código de dominio aún no mergeado (robots, sitemap, canonical, plantillas). Flujo siguiente: rama → `staging` (QA) → PR a `main`.                                                                                                                                                                                                                                                                                                 |
| D-QA-6 | Turnstile.                                                     | Reutilizar el widget `iroko`: el hostname `chelipe.com` cubre sus subdominios. Se cambia solo si la prueba de login en QA falla.                                                                                                                                                                                                                                                                                                                                                                                                             |
| D-QA-7 | Aceptaciones Cloud de GitHub (D-06).                           | Pasan a QA en un PR propio: `nightly.yml` (Playwright) y `access-account-cloud-acceptance.yml` leerán origen y ref del entorno `preview`. `mercadopago-sandbox-acceptance.yml` sigue contra producción hasta resolver D-QA-2. Ventaja adicional: el nightly diario evita la pausa de 7 días del proyecto Free.                                                                                                                                                                                                                               |

## Manejo de secretos

- Claude no lee, imprime ni pega secretos. Los valores (contraseña de la DB QA,
  clave Resend QA, secreto Turnstile, secreto Google y secreto del cron) los
  carga el propietario en su propia sesión de PowerShell con
  `Read-Host -MaskInput` en variables `$env:IROKO_QA_*`. Los comandos solo
  referencian esas variables.
- Los archivos temporales viven en `$qa = Join-Path $env:TEMP 'iroko-qa'`,
  fuera del repositorio, y se borran al cerrar cada fase.
- **Nunca** se ejecuta `supabase config push`, `link` ni `db push` desde la
  raíz del repo: allí `supabase/.temp` está enlazado a producción y el
  `config.toml` es el perfil local (desactivaría el captcha).
- Las credenciales de QA son nuevas y propias de QA. No se rota ni regenera
  ninguna credencial de producción.

## Fases

Orden: el código va primero, porque sin él el host QA sería indexable. Luego
siguen Supabase, Resend/Google, Vercel, Cloudflare, la verificación, GitHub y
la observabilidad. Antes de cualquier proceso pesado se revisa `docker ps -a`,
y no se corren builds en paralelo.

### 0. Código: `noindex` fuera de Production (local, sin efecto externo)

- `src/proxy.ts`: `applyIndexingPolicy` agrega `noindex` cuando
  `env.VERCEL_ENV` está definida y es distinta de `production` (D-QA-4), además
  del caso actual de host no canónico.
- `src/proxy.test.ts`: casos para Preview con host canónico → `noindex`;
  Production con host canónico → sin header; sin `VERCEL_ENV` (self-hosted) con
  host canónico → sin header; y la regla de alias que ya existe.
- Validación: `pnpm typecheck`, `pnpm lint`, `pnpm test src/proxy` y Prettier
  sobre los archivos tocados. Commit en `feat/qa-preview-environment`.
- Rollback: revertir el commit.

### 1. Supabase `iroko-qa` — Externo

| Paso | Comando (PowerShell del propietario)                                                                                                                                                                                                                                                                       | Verificación                                                                                                                                                          | Rollback                                                           |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| 1.1  | `supabase projects create iroko-qa --org-id woekmxaaezehxymnhsdv --region us-east-2 --db-password $env:IROKO_QA_DB_PASSWORD`                                                                                                                                                                               | `supabase projects list`: `iroko-qa` ACTIVE_HEALTHY y producción intacta. Registrar `QA_REF` aquí.                                                                    | `supabase projects delete <QA_REF>`, previa confirmación aparte.   |
| 1.2  | Workdir temporal: copiar `supabase/migrations`, `supabase/templates` y `supabase/functions/process-email-queue` a `$qa\supabase\`, y escribir el `config.toml` mínimo del [apéndice](#apéndice-configtoml-mínimo-de-qa). `supabase link --project-ref <QA_REF> --workdir $qa -p $env:IROKO_QA_DB_PASSWORD` | `Get-Content $qa\supabase\.temp\project-ref` = `QA_REF`. `supabase/.temp` del repo sin cambios (`git status`).                                                        | Borrar `$qa`.                                                      |
| 1.3  | `supabase db push --workdir $qa --dry-run`, y luego sin `--dry-run`. Sin `--include-seed`: el seed tiene valores locales de Vault.                                                                                                                                                                         | `supabase migration list --workdir $qa` con 195 locales = remotas. `get_advisors` (security) sin errores nuevos frente a producción.                                  | Proyecto desechable: reset del QA o borrarlo.                      |
| 1.4  | Leer producción sin escribir: el mismo `config.toml` mínimo en `$prodtmp`, enlazado a `rgrxlygtmvavqzkjyywg`, y `supabase config diff --workdir $prodtmp`, para alinear con producción los valores no ligados a la URL (MFA, OTP, rate limits). Borrar `$prodtmp`.                                         | El diff solo muestra diferencias esperadas (URLs, SMTP, captcha secret).                                                                                              | —                                                                  |
| 1.5  | `supabase config diff --workdir $qa`, revisar, y luego `supabase config push --workdir $qa`.                                                                                                                                                                                                               | Un segundo `config diff` sin diferencias declaradas. Site URL `https://preview.chelipe.com`, redirects solo del host QA, captcha, SMTP Resend, hook y Google activos. | Push con `[auth.email.smtp] enabled = false` o borrar el proyecto. |
| 1.6  | El propietario, en el SQL Editor del proyecto QA: `select vault.create_secret('https://<QA_REF>.supabase.co','project_url');` y `select vault.create_secret('<CRON_SECRET>','email_worker_secret');`. Sin `billing_worker_url` ni `webhook_worker_url` (D-QA-3).                                           | `select name from vault.secrets` lista solo esos dos nombres.                                                                                                         | `delete from vault.secrets where name = …`.                        |
| 1.7  | `supabase functions deploy process-email-queue --workdir $qa --no-verify-jwt`, luego `supabase secrets set --workdir $qa --env-file $qa\edge.env` (`RESEND_API_KEY`, `FROM_EMAIL=no-reply@chelipe.com`, `CRON_SECRET`) y `Remove-Item $qa\edge.env`.                                                       | `supabase functions list --workdir $qa`: ACTIVE. `supabase secrets list --workdir $qa` muestra los tres nombres (solo digest).                                        | `supabase functions delete process-email-queue --workdir $qa`.     |
| 1.8  | Ninguno: las migraciones ya programan los crons (`process-email-queue`, `process-webhook-deliveries`, limpiezas).                                                                                                                                                                                          | `supabase db query --workdir $qa --linked "select * from private.email_worker_health()"`: 2xx e `invoked_at` reciente.                                                | —                                                                  |

Límite del plan Free: el proyecto se **pausa tras 7 días sin actividad**. Se
reactiva desde el panel (o con `restore_project` del MCP) y los datos se
conservan. El nightly (D-QA-7) lo mantiene activo. Si alguna vez hace falta
otro proyecto temporal, primero hay que pausar QA (el cupo Free es de dos
proyectos activos).

### 2. Resend y Google — Externo (lo hace el propietario en cada panel)

- **Resend:** crear la clave `iroko-qa` con permiso _Sending access_ y dominio
  `chelipe.com`. Se usa en tres lugares de QA: SMTP de Auth (1.5), secreto de
  la Edge Function (1.7) y `RESEND_API_KEY` de Vercel para `staging` (3.2).
  Rollback: borrar la clave.
- **Google:** en el cliente OAuth de Iroko (proyecto GCP `pruebas-401718`,
  número `977414530520` según el plan de dominio), agregar el Redirect URI
  `https://<QA_REF>.supabase.co/auth/v1/callback`. No se agregan orígenes
  JavaScript, porque el flujo pasa por Supabase. Rollback: quitar el URI.

### 3. Vercel — Externo

| Paso | Acción                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Verificación                                                                                                                                                       | Rollback                                                                     |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------- |
| 3.1  | Crear la rama remota `staging` (D-QA-5): `git push origin feat/qa-preview-environment:refs/heads/staging`. Requiere autorización de push.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | `git ls-remote --heads origin staging`. Vercel crea un Preview (fallará o quedará apuntando a producción hasta 3.2: no usarlo antes).                              | `git push origin --delete staging`.                                          |
| 3.2  | Overrides de la rama `staging` (CLI 59: `vercel env add NOMBRE preview staging`, con el valor por stdin desde `$env:`). **Valores QA:** `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `SITE_URL=https://preview.chelipe.com`, `RESEND_API_KEY`, `IMPERSONATION_COOKIE_SECRET` (nuevo, 64 hex, generado por el propietario), `BILLING_DEFAULT_PROVIDER=mock`, `ALLOW_MOCK_BILLING=true`. **`qa-not-used`:** `POSTGRES_URL`, `POSTGRES_PRISMA_URL`, `POSTGRES_URL_NON_POOLING`, `POSTGRES_PASSWORD`, `POSTGRES_HOST`, `POSTGRES_USER`, `POSTGRES_DATABASE`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_JWT_SECRET`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_AUTH_EXTERNAL_GOOGLE_SECRET`, `SUPABASE_AUTH_CAPTCHA_SECRET`, `MERCADOPAGO_ACCESS_TOKEN`, `MERCADOPAGO_WEBHOOK_SECRET`. `MERCADOPAGO_WEBHOOK_URL=https://preview.chelipe.com/api/webhooks/mercadopago` (debe ser una URL válida; no se registra en ningún proveedor). | Ver la lista con `vercel env ls preview staging`. `vercel env ls production` es igual al de hoy (comparar nombres, targets y fechas con la tabla de evidencia).    | `vercel env rm NOMBRE preview staging` para cada override.                   |
| 3.3  | Asignar el dominio a la rama: `vercel api /v10/projects/iroko/domains --method POST` con `{"name":"preview.chelipe.com","gitBranch":"staging"}` y el `teamId` del team.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | `vercel api /v9/projects/iroko/domains`: `preview.chelipe.com` con `gitBranch: staging`. `vercel api /v6/domains/preview.chelipe.com/config` da el CNAME esperado. | `vercel api /v9/projects/iroko/domains/preview.chelipe.com --method DELETE`. |
| 3.4  | Redeploy del último commit de `staging` para tomar los overrides: `vercel redeploy <url> --target preview`, o un commit vacío autorizado.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Deploy Ready y alias `preview.chelipe.com` asignado.                                                                                                               | Borrar el deployment.                                                        |

Deployment Protection (Standard) también protege `preview.chelipe.com`. Para
navegar en QA hay que tener sesión en Vercel (el propietario), y los procesos
automáticos usan `x-vercel-protection-bypass` con el secreto de automatización
existente. Nadie más puede abrir QA, y Google no puede indexarlo aunque falle
el `noindex`.

### 4. Cloudflare — Externo

- Crear un CNAME `preview` hacia el destino exacto que indique 3.3 (en apex/www
  es `04ebc5ae4f26a4cb.vercel-dns-017.com`; usar el que dé Vercel), en **DNS
  only**, con el comentario `Iroko QA`.
- Verificación: `Resolve-DnsName preview.chelipe.com -Server 1.1.1.1`, Vercel
  marca el dominio como válido y el certificado TLS emitido.
- Rollback: borrar el registro (el ID se anota aquí al crearlo).

### 5. Verificación de aceptación (QA real)

Hecho solo con evidencia; lo que falte se marca `[NO VERIFICADO]`.

1. HTTP: `https://preview.chelipe.com/es` sin sesión de Vercel → 401 de
   protección. Con sesión o bypass → 200 y `X-Robots-Tag: noindex` en la página
   y en `/robots.txt`. `https://www.chelipe.com/es` sin `X-Robots-Tag`.
2. Login con email y contraseña en QA (captcha visible y aceptado). El usuario
   queda creado en `iroko-qa` y **no** en producción (consultar ambos con
   `auth.users` por email).
3. Reset de contraseña: llega el correo de `no-reply@chelipe.com`, el enlace
   apunta a `https://preview.chelipe.com/auth/click…`, abre el formulario en el
   locale correcto y el login posterior funciona.
4. Correo de la cola: acción de la app que encola (por ejemplo, una
   invitación a un destinatario controlado). En Resend aparece **delivered** y
   `email_worker_health()` de QA muestra 2xx.
5. Google OAuth en QA completa PKCE y vuelve a `preview.chelipe.com`.
6. Producción sin cambios: `vercel env ls production` igual al de hoy, sin
   escrituras en `rgrxlygtmvavqzkjyywg` (`supabase config diff` enlazado a
   producción en un directorio temporal sin cambios nuevos), mismo deployment
   en www, y el DNS de apex/www intacto.

### 6. GitHub — Externo

- 6.1: actualizar los secretos del entorno `preview` a QA con
  `gh secret set NOMBRE --env preview` (el valor lo pega el propietario):
  `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`,
  `SUPABASE_SECRET_KEY`, `SITE_URL`, `RESEND_API_KEY`,
  `IROKO_E2E_TEST_USER_EMAIL` y `IROKO_E2E_TEST_USER_PASSWORD` (usuario fixture
  nuevo en QA). Agregar las variables `ACCEPTANCE_ORIGIN=https://preview.chelipe.com`
  y `SUPABASE_PROJECT_REF=<QA_REF>`. Hoy ningún workflow lee `preview`, así que
  no tiene efecto inmediato. Rollback: restaurar el valor previo (no es legible,
  así que primero se documenta su procedencia) o borrar las variables.
- 6.2 (PR propio, D-QA-7): `nightly.yml` (jobs de Playwright) y
  `access-account-cloud-acceptance.yml` pasan a `environment: preview` y leen
  `vars.ACCEPTANCE_ORIGIN`/`vars.SUPABASE_PROJECT_REF`. Los literales de
  `access-account-cloud-acceptance.spec.ts`, `cleanup-access-account-fixture.mjs`
  y `test-account-api-*.mjs` se leen del entorno. La guarda se conserva
  (aborta si origen y ref no coinciden con el par aceptado). El job
  `email-worker-health` sigue en `production`, porque vigila producción.
  `mercadopago-sandbox-acceptance.yml` no cambia. Se registra la decisión D-06
  en el runbook de aceptación Cloud.

### 7. Sentry y PostHog — Externo menor

- Sentry: no hay cambio de código, porque los eventos de QA ya llegan con
  `environment: preview`. Revisar solo lectura que las alertas filtren
  `environment:production`. Si no lo hacen, decidir aparte.
- PostHog (proyecto 538546): excluir `environment = preview` en el filtro de
  usuarios internos y de prueba del proyecto. Rollback: quitar el filtro.
  Alternativa sin cambio de proveedor: no hacer nada y filtrar por la propiedad.

### 8. Documentación

`docs/current-state.md` (tabla de entornos), el plan de dominio (fase G,
D-06 resuelta), `mvp-cloud-acceptance.md` (origen por entorno),
`email-queue.md` (comandos con `--workdir` para QA) y este plan, con la
evidencia y los IDs creados (`QA_REF`, ID del registro DNS y deployment). Sin
valores secretos.

## Riesgos

- **Integración Supabase↔Vercel:** si vuelve a sincronizar sus 16 variables
  (por ejemplo, al rotar claves de producción), no debería tocar overrides por
  rama, porque son entradas distintas y sin `configurationId`. **[NO
  VERIFICADO]**: después de la primera sincronización se confirma con
  `vercel env ls preview staging`.
- **Cuota de Resend compartida** (100/día): las pruebas de QA consumen cupo de
  producción. Usar destinatarios controlados y pocos envíos.
- **Deriva de esquema:** QA recibe migraciones solo con `db push --workdir $qa`
  manual. Antes de cada ronda de QA, revisar `migration list`.
- **Credenciales en el deploy de QA:** después de 3.2, el deploy de `staging`
  contiene secretos de QA o placeholders. Siguen heredados de Preview el DSN de
  Sentry, el token de PostHog y la site key de Turnstile (públicos por diseño),
  `SENTRY_AUTH_TOKEN` (solo build, scope `org:ci`) y `MOCK_BILLING_SECRET`
  (inerte en hosting).

## Apéndice: `config.toml` mínimo de QA

Se escribe en `$qa\supabase\config.toml`. Los bloques `[auth.email.template.*]`
se copian literalmente del `supabase/config.toml` del repo (asunto y
`content_path`). Los valores marcados con † se confirman en 1.4 contra
producción antes del push.

```toml
project_id = "iroko-qa"

[auth]
site_url = "https://preview.chelipe.com"
additional_redirect_urls = ["https://preview.chelipe.com/**"]

[auth.email]
enable_confirmations = true
otp_length = 8          # †
max_frequency = "1m"    # †

[auth.email.smtp]
enabled = true
host = "smtp.resend.com"
port = 465
user = "resend"
pass = "env(IROKO_QA_RESEND_API_KEY)"
admin_email = "no-reply@chelipe.com"
sender_name = "Iroko QA"

[auth.captcha]
enabled = true
provider = "turnstile"
secret = "env(IROKO_QA_TURNSTILE_SECRET)"

[auth.mfa.totp]
enroll_enabled = true   # †
verify_enabled = true   # †

[auth.hook.custom_access_token]
enabled = true
uri = "pg-functions://postgres/public/custom_access_token_hook"

[auth.external.google]
enabled = true
client_id = "env(GOOGLE_CLIENT_ID)"
secret = "env(IROKO_QA_GOOGLE_SECRET)"

[functions.process-email-queue]
verify_jwt = false
```
