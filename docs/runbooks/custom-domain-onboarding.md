# Runbook: incorporar un dominio personalizado

Procedimiento reutilizable para mover una instalación de Iroko desde un alias de
plataforma (por ejemplo `<proyecto>.vercel.app`) a un dominio propio. El código
no debe contener el dominio: todo se expresa con `SITE_URL` y la configuración
de cada proveedor. Los valores de una instalación concreta viven en su plan de
ejecución, no aquí.

Variables del procedimiento:

| Símbolo        | Significado                                              | Ejemplo                      |
| -------------- | -------------------------------------------------------- | ---------------------------- |
| `CANONICAL`    | Origen canónico HTTPS, sin path                          | `https://www.example.com`    |
| `APEX`         | Dominio raíz que redirige con 308 a `CANONICAL`          | `https://example.com`        |
| `LEGACY`       | Alias anterior que sigue sirviendo durante la transición | `https://app-xyz.vercel.app` |
| `SUPABASE_REF` | Proyecto Supabase Cloud                                  | `abcd1234`                   |

## 0. Reglas

- Agregar antes de retirar: cada allowlist (Auth, Turnstile, firewall, OAuth)
  incluye `CANONICAL` y `LEGACY` hasta cerrar la transición.
- Un cambio de proveedor por paso, con evidencia sin secretos y rollback propio.
- Production, Preview y Development se configuran por separado; nunca se copia
  el valor de Production a Preview.
- Las URLs no son secretos. Guardar `SITE_URL` y `*_WEBHOOK_URL` como variables
  legibles (no `sensitive`) para poder verificarlas sin descifrar credenciales.

## 1. Ficha previa (solo lectura)

1. Vercel: dominios del proyecto, redirect 308 de `APEX`, revisión en
   Production, nombres y alcance de variables, reglas de firewall.
2. DNS: zona activa, nameservers delegados, registros apex/www en DNS only
   (sin proxy), MX/TXT existentes, DNSSEC.
3. Supabase Auth: Site URL, Redirect URLs, SMTP y remitente, captcha.
4. Turnstile: hostnames del widget (un hostname cubre sus subdominios).
5. Correo: dominio verificado en el proveedor y remitentes en app, SMTP de Auth
   y Edge Functions.
6. OAuth (Google): authorized domains y JavaScript origins de la pantalla de
   consentimiento. El redirect URI es el callback de Supabase y no cambia.
7. Billing: URL de notificación efectiva por aplicación y modo; workers salientes
   (`billing_worker_url`, `webhook_worker_url` en Vault).
8. CI/CD: secretos y variables por entorno de GitHub, workflows con hosts fijos.
9. Observabilidad: Sentry (túnel `/sentry-tunnel`), PostHog (`/ingest`,
   authorized URLs), Vercel Analytics/Speed Insights.
10. Plan de hosting: confirmar que el plan permite uso comercial y cuántas
    reglas de firewall admite antes de agregar reglas por host.
11. Protección del dominio: SPF/DMARC aunque el dominio aún no envíe correo,
    buzones de contacto (reenvío) y propiedad en Google Search Console.
12. Literales: buscar en el código el alias anterior y cualquier dominio fijo
    (`tracePropagationTargets`, correos de contacto, textos legales).

## 2. Cambios de repositorio (PR, sin efectos externos)

- `SITE_URL` validado como origen HTTP(S) sin credenciales, path, query ni
  fragmento, con un único validador compartido por runtime y build.
- `robots.txt` y `sitemap.xml` generados desde `SITE_URL` en el artefacto que
  efectivamente se sirve; ningún archivo generado se versiona en `public/`.
- `metadataBase`, canonical y `hreflang` por locale derivados de `SITE_URL`.
- Workflows Cloud leen el origen de una variable del entorno protegido de
  GitHub, no de un literal.
- `supabase/config.toml` sin comodines globales de plataforma en redirects.
- Hosts distintos al de `SITE_URL` responden con `X-Robots-Tag: noindex`.
- Sentry propaga trazas al mismo origen y a `SITE_URL`, sin dominios fijos.

Gate: `pnpm typecheck && pnpm lint`, formatter y tests focalizados.

## 3. Proveedores (cada paso requiere autorización explícita)

| Paso | Acción                                                                                     | Verificación                                          | Rollback                              |
| ---- | ------------------------------------------------------------------------------------------ | ----------------------------------------------------- | ------------------------------------- |
| 3.1  | Supabase Auth: agregar `CANONICAL/**` a Redirect URLs, conservar `LEGACY/**`               | Lectura de la configuración                           | Quitar la entrada                     |
| 3.2  | Turnstile: confirmar hostname de `APEX` en el widget                                       | Login con captcha en `CANONICAL`                      | Restaurar lista previa                |
| 3.3  | Firewall: duplicar reglas con condición de host para `CANONICAL`                           | Petición de prueba permitida/denegada                 | Desactivar la regla nueva             |
| 3.4  | Vercel `SITE_URL` (Production) = `CANONICAL` y redeploy                                    | robots, sitemap, metadata y correos con `CANONICAL`   | Valor previo y redeploy/rollback      |
| 3.5  | Supabase Site URL = `CANONICAL`                                                            | Correo de confirmación/reset apunta a `CANONICAL`     | Valor previo                          |
| 3.6  | OAuth: authorized domain y origins                                                         | Login Google en `CANONICAL`                           | Quitar entradas                       |
| 3.7  | Correo: verificar dominio (SPF, DKIM, DMARC), luego cambiar remitentes en app, SMTP y Edge | Envío a destinatario controlado en los tres circuitos | Remitente previo                      |
| 3.8  | Billing: nueva URL de notificación para nuevas operaciones; workers en pasos separados     | Firma, idempotencia y conciliación en sandbox         | URL previa; el alias sigue recibiendo |
| 3.9  | CI: variable de origen de aceptación = `CANONICAL`                                         | Ejecución verde contra la revisión correcta           | Valor previo                          |

## 4. Verificación final

- `http://APEX/ruta?q=1` → 308 → `https://APEX/...` → 308 → `CANONICAL/ruta?q=1`,
  sin ciclos. `LEGACY` sigue respondiendo.
- Auth completo en `CANONICAL`: registro, confirmación, reset, OAuth/PKCE,
  invitación, MFA, logout; enlaces emitidos antes del cambio siguen funcionando.
- SEO: un solo canonical por página, sitemap/robots con `CANONICAL`, Preview
  con `noindex`.
- Observabilidad: CSP sin violaciones, captura solo tras consentimiento.

## 5. Retiro del alias anterior

Solo con evidencia de: cero tráfico relevante en `LEGACY`, enlaces de correo
expirados, webhooks de operaciones antiguas conciliados y CI apuntando a
`CANONICAL`. Entonces se quita `LEGACY` de Auth, Turnstile, firewall y OAuth, y
se decide si redirige con 308 a `CANONICAL`. Un 308 puede quedar cacheado en
clientes: revertirlo en el panel no lo revierte de inmediato.
