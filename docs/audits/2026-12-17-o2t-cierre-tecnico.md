# O2-T — Evidencia y registro de hallazgos (17 dic 2026)

Evidencia consolidada del [plan O2-T](../exec-plans/active/2026-12-17-o2t-cierre-tecnico.md).
El plan conserva el detalle por lote y la tabla de control; este informe
registra los hallazgos con su disposición. Candidato: `main` = `6e34fb5` (#309).
Todas las verificaciones fueron de solo lectura salvo la sincronización de
`staging`, autorizada por el propietario.

## Registro de hallazgos

| ID     | Sev.  | Área            | Hallazgo                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Evidencia                                                                                            | Disposición                                                                                                                                  |
| ------ | ----- | --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| O2T-01 | Media | Vercel/Preview  | `preview.chelipe.com` servía la rama `staging` 3 commits atrás de `main` (sin #307, #308, #309)                                                                                                                                                                                                                                                                                                                                                                                                                     | `vercel inspect`, `git rev-list` (Lote 1a)                                                           | **Corregido** 17-dic: merge `24124fc` en `staging`, deployment `dpl_APi3FH4f…` `success`                                                     |
| O2T-02 | Alta  | Dependencias    | Alerta Dependabot crítica `vite` 8.1.6 (GHSA-p4f5-76q4-ffq7, corregida en 8.1.7), scope desarrollo; PR automáticos de seguridad de `vite` y `semver` fallan desde el 16-dic                                                                                                                                                                                                                                                                                                                                         | `gh api …/dependabot/alerts`, `gh run list --event dynamic`                                          | Lote 7: subir a ≥ 8.1.7 tras leer el advisory; diagnosticar fallo de Dependabot                                                              |
| O2T-03 | Baja  | CI/CD           | Sin `concurrency` en `codeql.yml`, `nightly.yml`, `mercadopago-sandbox-acceptance.yml`                                                                                                                                                                                                                                                                                                                                                                                                                              | Lectura de workflows                                                                                 | Lote 7, opcional                                                                                                                             |
| O2T-04 | Media | Supabase/worker | H14/B09: `process-webhook-deliveries` hace `POST` cada minuto sin trabajo pendiente; la regla WAF de Vercel responde 429 (360 en 6 h). Sin endpoints ni entregas                                                                                                                                                                                                                                                                                                                                                    | `net._http_response`, `pg_get_functiondef`, tablas vacías (Lote 1b)                                  | **Opción A aprobada** (salida temprana sin pendientes), Lote 7; B de respaldo, C antes del primer endpoint real                              |
| O2T-05 | Media | Observabilidad  | Los eventos de Sentry no llevan `release`: la release `6e34fb5…` existe pero 0 eventos la referencian; sin correlación evento → SHA                                                                                                                                                                                                                                                                                                                                                                                 | Sentry `find_releases`, `search_errors` por release (Lote 1c)                                        | Lote 7, prioridad alta                                                                                                                       |
| O2T-06 | Media | Seguridad/CSP   | IROKO-5: algo en `/es/dashboard` ejecuta `eval` y la CSP de producción lo bloquea (51 eventos, 1 usuario, 15→17-dic). Posible función rota                                                                                                                                                                                                                                                                                                                                                                          | Sentry IROKO-5; `src/proxy.ts` permite `unsafe-eval` solo en dev                                     | Lote 4: identificar origen; no relajar la CSP                                                                                                |
| O2T-07 | Baja  | Analítica       | PostHog recibe eventos de `localhost:3000` (70/7 d) en el proyecto Cloud junto a producción (269/7 d)                                                                                                                                                                                                                                                                                                                                                                                                               | PostHog `execute-sql` por `$host`                                                                    | Lote 7, opcional                                                                                                                             |
| O2T-08 | Baja  | Sentry          | IROKO-S: 2 eventos «unexpected response» en `/dashboard/org/settings` el 16-dic (ventana de deploys/reset)                                                                                                                                                                                                                                                                                                                                                                                                          | Sentry IROKO-S                                                                                       | Vigilar; reabrir si reaparece después del 17-dic                                                                                             |
| O2T-09 | Alta  | Auth            | **Reclasificado: sin defecto evidenciado.** Cronología en `auth_logs`: el usuario `97309334…` (mismo correo) inicia sesión hasta las 02:06Z del 17-dic; el reset de Cloud (~02:34Z) borra `auth.users`; a las 03:02Z el primer login con Google da de alta `c2af9626…` (`user_signedup`, provider google). Hoy existe un solo usuario para ese correo, sin duplicados. La «cuenta nueva» fue efecto del reset. El 400 `redirect_uri_mismatch` está resuelto (URI autorizada en «Cliente web 1» de `pruebas-401718`) | `auth_logs`, `auth.users`/`auth.identities` (lectura), `/auth/v1/authorize`, captura del propietario | Sin cambios. Verificación humana: entrar por OTP con el mismo correo y luego por Google; ambos deben llegar a la misma cuenta y organización |
| O2T-10 | Media | Correo          | FIX-11: el correo de cambio de email usa la misma redacción para la dirección anterior y la nueva                                                                                                                                                                                                                                                                                                                                                                                                                   | Planilla «Plan de correcciones»                                                                      | Lote 7: corrección de plantillas e i18n                                                                                                      |
| O2T-11 | Info  | Supabase        | Advisors performance: FK `documents_project_account_fkey` sin índice; `private.rate_limits` sin PK; 59 índices sin uso tras el reset                                                                                                                                                                                                                                                                                                                                                                                | Supabase advisors (Lote 1c)                                                                          | Diferido a O3                                                                                                                                |
| O2T-12 | Info  | Herramientas    | PageSpeed Insights API anónima devuelve 429 (cuota compartida agotada); Lighthouse no está en las dependencias del repo                                                                                                                                                                                                                                                                                                                                                                                             | `Invoke-RestMethod` a `pagespeedonline/v5` (Lote 2)                                                  | **Resuelto** 17-dic: el propietario creó `PAGESPEED_API_KEY` en `.env.local`                                                                 |
| O2T-13 | Media | Vercel env      | **Confirmado:** Preview no define `AUTH_EMAIL_OTP_ENABLED` (default `false` en `src/env.ts:34`) ni su secret, así que `preview.chelipe.com` muestra login con contraseña mientras Production usa código OTP. Preview no replica el contrato de auth de Production                                                                                                                                                                                                                                                   | `vercel env ls`; `src/env.ts`; `src/lib/auth/email-otp-context.ts:23`                                | Agregar ambas variables al entorno Preview de Vercel (secret propio, no el de Production). Requiere autorización                             |
| O2T-14 | Media | Vercel env      | El entorno Development de Vercel contiene credenciales de Supabase Cloud (`SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_SECRET_KEY`, `POSTGRES_PASSWORD`, `SUPABASE_JWT_SECRET`) como tipo «Config» (legibles); `vercel env pull` las copiaría a máquinas locales                                                                                                                                                                                                                                                          | `vercel env ls`                                                                                      | Decisión del propietario: quitarlas de Development o marcarlas sensibles. No ejecutado                                                       |
| O2T-15 | Baja  | Supabase logs   | PostgREST: 2242 «Warp server error: Thread killed by timeout manager» en 24 h                                                                                                                                                                                                                                                                                                                                                                                                                                       | `query_logs` sobre `postgrest_logs`                                                                  | Investigar si es benigno (conexiones lentas o keep-alive) o afecta peticiones; Lote 4 o O3                                                   |
| O2T-18 | Baja  | GitHub env      | El environment `preview` de GitHub recibe los deployments de Vercel (37 «Preview»; los nombres no distinguen mayúsculas) pero además guarda 16 secrets que ningún workflow usa (incluye `SUPABASE_SECRET_KEY`, credenciales E2E y `VERCEL_AUTOMATION_BYPASS_SECRET`) y no tiene regla de protección                                                                                                                                                                                                                 | `gh api .../environments`, `.../deployments`, `rg environment: .github/workflows`                    | **Corregido** 17-dic con autorización: 16 secrets borrados; environment y deployments intactos; `production` conserva sus 16                 |

## Baseline Lighthouse exploratorio (PageSpeed Insights, 17-dic, 1 corrida por ruta)

Laboratorio de PSI con API key; sin datos de campo CrUX (tráfico insuficiente).
En todas las corridas la URL final fue la ruta pedida (no un challenge).

| Estrategia | Ruta          | Perf | A11y | BP  | SEO | LCP   | CLS       | TBT    | FCP   | SI    |
| ---------- | ------------- | ---- | ---- | --- | --- | ----- | --------- | ------ | ----- | ----- |
| Móvil      | `/es`         | 94   | 96   | 96  | 100 | 1,1 s | 0,001     | 290 ms | 1,1 s | 2,8 s |
| Móvil      | `/es/pricing` | 99   | 96   | 96  | 100 | 1,1 s | 0         | 100 ms | 1,1 s | 2,3 s |
| Móvil      | `/es/login`   | 88   | 100  | 96  | 63  | 3,8 s | 0         | 90 ms  | 1,1 s | 2,1 s |
| Móvil      | `/es/signup`  | 74   | 96   | 96  | 63  | 3,8 s | **0,281** | 90 ms  | 1,1 s | 2,1 s |
| Desktop    | `/es`         | 86   | 96   | 96  | 100 | 0,3 s | 0         | 310 ms | 0,3 s | 1,3 s |
| Desktop    | `/es/pricing` | 100  | 96   | 96  | 100 | 0,3 s | 0         | 80 ms  | 0,3 s | 0,6 s |
| Desktop    | `/es/login`   | 100  | 100  | 96  | 63  | 0,3 s | 0         | 20 ms  | 0,3 s | 0,6 s |
| Desktop    | `/es/signup`  | 100  | 96   | 96  | 63  | 0,3 s | 0         | 40 ms  | 0,3 s | 0,5 s |

Lectura: rutas de marketing sanas. Puntos a atender en el Lote 5 (con 3
corridas y mediana antes de concluir):

- O2T-16 (Media): `/es/signup` móvil **CLS 0,281** (umbral «pobre» > 0,25) y LCP
  3,8 s en login/signup móvil. Hipótesis: el widget de Turnstile u otro elemento
  tardío desplaza el formulario. Defecto focal candidato a corrección.
- O2T-17 (Baja): SEO 63 en login/signup. No se encontró `noindex` en la
  respuesta; identificar la auditoría que falla (probablemente `is-crawlable`,
  enlaces o `meta description`). Si las páginas de auth deben ser no indexables,
  documentarlo como intencional.
- TBT ~300 ms en Home (móvil y desktop): oportunidad de JS, estructural → O3.

## Lote 3 — Auth y correo (17-dic)

- **Resend**: dominio `chelipe.com` verificado (us-east-1, envío activo,
  tracking de aperturas y clics apagado). 11 envíos registrados desde el
  1-dic, **todos `delivered`**, sin rebotes ni quejas. DNS: SPF en
  `send.chelipe.com` (`include:amazonses.com ~all`), DKIM
  `resend._domainkey` presente, DMARC `p=none` con informes a Cloudflare.
  Sin envíos de prueba nuevos.
- Asuntos sin tildes en correos del 1 y 16-dic («enlace magico», «contrasena»):
  ya no existen en `supabase/config.toml`; eran plantillas anteriores al
  `config push` del 16-dic. Sin acción.
- O2T-19 (Baja): el alta por Google no envía correo de bienvenida.
  `scheduleWelcomeEmail` solo se llama tras la verificación del registro nativo
  (`src/lib/auth/welcome-email.ts`, `auth/confirm/route.ts`,
  `(auth)/actions.ts`); es el diseño documentado. Decisión de producto: mantener
  o enviar también en el primer login OAuth.
- DMARC `p=none` solo monitorea; endurecer a `quarantine` es post-O2, tras
  revisar los informes.

## Sin hallazgo (acreditado)

- SHA ↔ CI ↔ deployment de `main`, protección de `main`, Actions fijadas por
  SHA, permisos y timeouts de workflows, TEST-06 (Lote 1a).
- Set exacto de 203 migraciones local = Cloud; email worker, cron, queues,
  Vault, Storage y Realtime Broadcast; advisors de seguridad sin ERROR (Lote 1b).

## No verificado

- Dominios del proyecto Vercel por CLI (se reutiliza ENV-06 de A1). Las
  variables de entorno sí se verificaron por nombre y entorno con `vercel env ls`.
- Logs de Vercel; logs de Resend (Lote 3).
- Config Auth: verificada parcialmente por el endpoint público
  `/auth/v1/settings` (proveedores activos `google` y `email`, signup abierto,
  autoconfirmación de correo apagada, SAML apagado, sin teléfono). Plantillas,
  SMTP y redirect URLs siguen sin lectura directa.
