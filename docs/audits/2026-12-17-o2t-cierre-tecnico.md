# O2-T — Evidencia y registro de hallazgos (17 dic 2026)

Evidencia consolidada del [plan O2-T](../exec-plans/completed/2026-12-17-o2t-cierre-tecnico.md).
El plan conserva el detalle por lote y la tabla de control; este informe
registra los hallazgos con su disposición. Candidato: `main` = `6e34fb5` (#309).
Todas las verificaciones fueron de solo lectura salvo la sincronización de
`staging`, autorizada por el propietario.

## Registro de hallazgos

| ID     | Sev.  | Área            | Hallazgo                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Evidencia                                                                                            | Disposición                                                                                                                                                                                                                                                             |
| ------ | ----- | --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| O2T-01 | Media | Vercel/Preview  | `preview.chelipe.com` servía la rama `staging` 3 commits atrás de `main` (sin #307, #308, #309)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | `vercel inspect`, `git rev-list` (Lote 1a)                                                           | **Corregido** 17-dic: merge `24124fc` en `staging`, deployment `dpl_APi3FH4f…` `success`                                                                                                                                                                                |
| O2T-02 | Alta  | Dependencias    | **Corregido 17-dic.** Causa: el override exacto `vite: 8.1.6` en `pnpm-workspace.yaml` bloqueaba la corrección de Dependabot para GHSA-p4f5-76q4-ffq7 (crítica, RCE del servidor de desarrollo, alcance de desarrollo). Override subido a `8.1.7`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | PR #311 (`2c54b83`); alerta Dependabot #157 `fixed` 20:57:59Z; 0 alertas abiertas                    | Cerrado. El CI del #311 tuvo un timeout del E2E WebKit (paso de tests, intento 1) que pasó al relanzar; vigilar si se repite                                                                                                                                            |
| O2T-03 | Baja  | CI/CD           | Sin `concurrency` en `codeql.yml`, `nightly.yml`, `mercadopago-sandbox-acceptance.yml`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Lectura de workflows                                                                                 | Lote 7, opcional                                                                                                                                                                                                                                                        |
| O2T-04 | Media | Supabase/worker | H14/B09: `process-webhook-deliveries` hace `POST` cada minuto sin trabajo pendiente; la regla WAF de Vercel responde 429 (360 en 6 h). Sin endpoints ni entregas                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | `net._http_response`, `pg_get_functiondef`, tablas vacías (Lote 1b)                                  | **Corregido y verificado** 18-dic: PR #312 (`71a7bb6`), migración en Cloud; `net._http_response` en 6 h (06:24–12:23Z): 360 respuestas, todas 200, 0 × 429. Entrega sigue diferida hasta la opción C                                                                    |
| O2T-05 | Media | Observabilidad  | Los eventos de Sentry no llevan `release`: la release `6e34fb5…` existe pero 0 eventos la referencian; sin correlación evento → SHA                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Sentry `find_releases`, `search_errors` por release (Lote 1c)                                        | **Corregido** 17-dic en PR #312 (`71a7bb6`): `release` = SHA de Vercel en cliente, servidor y edge, con test. Verificado 22-dic: dos eventos de Production (IROKO-V, 21-dic) llevan la release `67c8f14`                                                                |
| O2T-06 | Media | CSP             | **Causa raíz identificada (Lote 4):** el reporte «Blocked unsafe eval» viene de un chunk propio de Next (`/_next/static/immutable/chunks/04m-dt8agkvdy.js`, `/es/login` de Preview, 17-dic 19:33Z). Zod 4 (`^4.6.6`) ejecuta la sonda `allowsEval` (`new Function("")` dentro de try/catch, `zod/v4/core/util.js:218`); la CSP la bloquea y el navegador la reporta aunque el error se trague. Sin impacto funcional: Zod cae al modo sin JIT. 237 eventos desde junio                                                                                                                                                                                                                                                                                                                                                                                                     | Sentry IROKO-5 (`sourceFile`, `effective-directive: script-src`); `node_modules/zod/v4/core/util.js` | **Corregido y verificado** 18-dic: PR #314 (`3cfc766`); `staging` sincronizada (`86664be`) y una visita real a `preview.chelipe.com/es/login` no generó eventos nuevos en IROKO-5 (último: 17-dic 19:33Z). CSP sin `unsafe-eval`                                        |
| O2T-07 | Baja  | Analítica       | PostHog recibe eventos de `localhost:3000` (70/7 d) en el proyecto Cloud junto a producción (269/7 d)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | PostHog `execute-sql` por `$host`                                                                    | Lote 7, opcional                                                                                                                                                                                                                                                        |
| O2T-08 | Baja  | Sentry          | IROKO-S: 2 eventos «unexpected response» en `/dashboard/org/settings` el 16-dic (ventana de deploys/reset)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Sentry IROKO-S                                                                                       | Vigilar; reabrir si reaparece después del 17-dic                                                                                                                                                                                                                        |
| O2T-09 | Alta  | Auth            | **Reclasificado: sin defecto evidenciado.** Cronología en `auth_logs`: el usuario `97309334…` (mismo correo) inicia sesión hasta las 02:06Z del 17-dic; el reset de Cloud (~02:34Z) borra `auth.users`; a las 03:02Z el primer login con Google da de alta `c2af9626…` (`user_signedup`, provider google). Hoy existe un solo usuario para ese correo, sin duplicados. La «cuenta nueva» fue efecto del reset. El 400 `redirect_uri_mismatch` está resuelto (URI autorizada en «Cliente web 1» de `pruebas-401718`). 21-dic: login con Google del propietario entra a la misma cuenta (sin alta nueva, `last_sign_in_at` actualizado). **Decisión del propietario (21-dic):** se acepta que «Continuar con Google» en `/login` dé de alta la cuenta si el correo no existe (comportamiento estándar de Supabase OAuth; no hay forma de cerrar el registro solo para OAuth) | `auth_logs`, `auth.users`/`auth.identities` (lectura), `/auth/v1/authorize`, captura del propietario | Sin cambios. Verificación humana: entrar por OTP con el mismo correo y luego por Google; ambos deben llegar a la misma cuenta y organización                                                                                                                            |
| O2T-10 | Media | Correo          | FIX-11: el correo de cambio de email usa la misma redacción para la dirección anterior y la nueva                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Planilla «Plan de correcciones»                                                                      | Lote 7: corrección de plantillas e i18n                                                                                                                                                                                                                                 |
| O2T-11 | Info  | Supabase        | Advisors performance: FK `documents_project_account_fkey` sin índice; `private.rate_limits` sin PK; 59 índices sin uso tras el reset                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Supabase advisors (Lote 1c)                                                                          | Diferido a O3                                                                                                                                                                                                                                                           |
| O2T-12 | Info  | Herramientas    | PageSpeed Insights API anónima devuelve 429 (cuota compartida agotada); Lighthouse no está en las dependencias del repo                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | `Invoke-RestMethod` a `pagespeedonline/v5` (Lote 2)                                                  | **Resuelto** 17-dic: el propietario creó `PAGESPEED_API_KEY` en `.env.local`                                                                                                                                                                                            |
| O2T-13 | Media | Vercel env      | **Confirmado:** Preview no define `AUTH_EMAIL_OTP_ENABLED` (default `false` en `src/env.ts:34`) ni su secret, así que `preview.chelipe.com` muestra login con contraseña mientras Production usa código OTP. Preview no replica el contrato de auth de Production                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | `vercel env ls`; `src/env.ts`; `src/lib/auth/email-otp-context.ts:23`                                | **Corregido y verificado** 18-dic: variables OTP en Preview y redeploy (17-dic); el propietario confirmó que `preview.chelipe.com/es/login` muestra solo correo y «Continuar»                                                                                           |
| O2T-14 | Media | Vercel env      | El entorno Development de Vercel contiene credenciales de Supabase Cloud (`SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_SECRET_KEY`, `POSTGRES_PASSWORD`, `SUPABASE_JWT_SECRET`) como tipo «Config» (legibles); `vercel env pull` las copiaría a máquinas locales                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | `vercel env ls`                                                                                      | **Corregido** 22-dic con autorización del propietario: siete variables borradas de Development; `vercel env ls development` ya no las muestra. Falta: desactivar Development en la integración Supabase ↔ Vercel (propietario)                                          |
| O2T-15 | Baja  | Supabase logs   | PostgREST: 2242 «Warp server error: Thread killed by timeout manager» en 24 h                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | `query_logs` sobre `postgrest_logs`                                                                  | Investigar si es benigno (conexiones lentas o keep-alive) o afecta peticiones; Lote 4 o O3                                                                                                                                                                              |
| O2T-18 | Baja  | GitHub env      | El environment `preview` de GitHub recibe los deployments de Vercel (37 «Preview»; los nombres no distinguen mayúsculas) pero además guarda 16 secrets que ningún workflow usa (incluye `SUPABASE_SECRET_KEY`, credenciales E2E y `VERCEL_AUTOMATION_BYPASS_SECRET`) y no tiene regla de protección                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | `gh api .../environments`, `.../deployments`, `rg environment: .github/workflows`                    | **Corregido** 17-dic con autorización: 16 secrets borrados; environment y deployments intactos; `production` conserva sus 16                                                                                                                                            |
| O2T-20 | Media | Vercel Hobby    | Aviso de Vercel: el team `pipec80-labs` usó el 75 % de las 4 h mensuales de Fluid Active CPU; al 100 % el proyecto se pausa. Sin desglose por ruta (MCP de Vercel 403). Sospechoso principal: el cron de webhooks llamaba cada minuto a `/api/internal/webhooks/worker` (corregido por O2T-04); el cron de correo usa Edge Function de Supabase y no cuenta                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Correo de Vercel 17-dic; `cron.job` en Cloud                                                         | **Mitigado** 22-dic: monitor de Sentry 7538945 de 60 a 300 s, autorizado por el propietario. Desde entonces responde en unos 2,5 s (antes, cerca de 1 s), quizá por arranque en frío `[NO VERIFICADO]`. Falta: ver el consumo en Usage → Fluid Active CPU (propietario) |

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
  Disposición rev. 3: si la causa es un `noindex` intencional (meta,
  `X-Robots-Tag` o `robots.txt`), se mantiene y no se quita para subir el
  puntaje; la auditoría exacta se identifica en el Lote 5.
- TBT ~300 ms en Home (móvil y desktop): oportunidad de JS, estructural → O3.

## Lote 5 — Lighthouse «después» (PSI, 21-dic, 3 corridas, mediana)

Production (`www.chelipe.com`), tras el deploy de #326. URL final = ruta
pedida en las 24 corridas.

| Estrategia | Ruta          | Perf | A11y | BP  | SEO | LCP   | CLS | TBT    | FCP   | SI    |
| ---------- | ------------- | ---- | ---- | --- | --- | ----- | --- | ------ | ----- | ----- |
| Móvil      | `/es`         | 94   | 96   | 100 | 100 | 0,9 s | 0   | 204 ms | 0,9 s | 4,6 s |
| Móvil      | `/es/pricing` | 99   | 96   | 100 | 100 | 0,9 s | 0   | 106 ms | 0,9 s | 2,1 s |
| Móvil      | `/es/login`   | 84   | 100  | 100 | 63  | 4,4 s | 0   | 122 ms | 1,1 s | 2,1 s |
| Móvil      | `/es/signup`  | 88   | 96   | 100 | 63  | 3,8 s | 0   | 102 ms | 1,1 s | 2,0 s |
| Desktop    | `/es`         | 99   | 96   | 100 | 100 | 0,3 s | 0   | 84 ms  | 0,3 s | 0,8 s |
| Desktop    | `/es/pricing` | 100  | 96   | 100 | 100 | 0,2 s | 0   | 72 ms  | 0,2 s | 0,7 s |
| Desktop    | `/es/login`   | 99   | 100  | 100 | 63  | 0,3 s | 0   | 97 ms  | 0,3 s | 0,7 s |
| Desktop    | `/es/signup`  | 99   | 96   | 100 | 63  | 0,3 s | 0   | 116 ms | 0,3 s | 0,5 s |

- **O2T-16 (CLS signup): no se reproduce.** CLS 0 en las 3 corridas móviles
  (baseline 0,281) y sin `layout-shifts` registrados. Sin cambio de código.
- **O2T-17 (SEO 63 en login/signup): intencional, se mantiene.** La única
  auditoría que falla es `is-crawlable`: `robots.txt` hace `Disallow` de las
  rutas de auth (`PRIVATE_ROOTS` en `src/lib/seo/public-routes.ts`). Por la
  disposición rev. 3 no se quita para subir el puntaje.
- **LCP móvil 3,8–4,4 s en login/signup:** el elemento LCP es el párrafo del
  banner de cookies (`body > div.border-border > p`), que se pinta en cliente
  tras la hidratación (≈930 ms de _element render delay_ sin throttling). Solo
  ocurre en la primera visita sin consentimiento; en Home el hero es mayor y el
  LCP queda en 0,9 s. Mejorarlo exige renderizar el banner en servidor —
  cambio de UX/estructura → O3, no se corrige en O2.
- Best Practices sube de 96 a 100 en todas las rutas; TBT de Home baja a
  204 ms (móvil) y 84 ms (desktop).

## Lote 6 — Calidad frontend automatizada (21-dic)

- **CI:** E2E en verde en los PRs del cierre (axe en auth, settings, billing y
  activity; hidratación; CSP; nuevo `localized-404.spec.ts`). Nightly de
  smoke contra Production en verde 19, 20 y 21-dic.
- **Barrido local** (build de producción de `main` `aa3a230`, Supabase
  Docker, Chrome): 4 idiomas × 8 rutas públicas/auth × 3 viewports (375, 768, 1440) × claro/oscuro = 192 cargas. Sin overflow horizontal, `lang` correcto,
  un `h1` y `<main>` por página, sin errores de consola ni recursos propios
  4xx/5xx. **Sin hallazgos.**
- Preview no fue necesario (orden CI → local → Preview).
- **Lote 4 relacionado:** soft-404 corregido (#326: rutas desconocidas y
  rutas diferidas por flag responden 404; causa: `Suspense` del layout de
  `[locale]` y `loading.tsx` global) y cookie de sesión con `Secure` en
  Vercel (#327, defaults de `@supabase/ssr` sin `Secure`). Headers de
  Production sin hallazgos. O2T-15 benigno (keep-alive de funciones
  congeladas cortado por warp; 5811/5811 requests REST 200 en 24 h).

## Reset de Supabase Cloud y preparación de Mercado Pago (21-dic)

Autorizado por el propietario con `main` en `e721197` y sin PRs abiertos.

- Antes, solo lectura: 1 usuario, 2 cuentas, 0 objetos de Storage, 10 cron y
  6 secretos de Vault. El vaciado de buckets se omitió por no haber objetos.
- `scripts/supabase-cloud-reset.sql` (agente) dejó 0 usuarios y 0 tablas en
  `public`. El bootstrap `--steps=db,buckets` lo corrió el propietario en su
  shell con los tres secretos de Vault copiados del Dashboard (el agente no
  vio los valores): 205 migraciones aplicadas y buckets sembrados.
- Después: `migration list` 205/205 con par, 0 usuarios, 0 cuentas, 4 buckets,
  10 cron activos, 6 secretos de Vault, 5 planes y `config diff` sin cambios
  (4 credenciales enmascaradas por la API no comparables). Los workers
  responden `200` cada minuto desde las 19:45 UTC; durante la escritura de
  Vault hubo un error de resolución (19:43) y un `429` (19:44), sin repetición.
- Auth, la Edge Function y sus secretos viven fuera de la base: el reset no
  los toca y no hizo falta `config push` ni el paso `secrets`.
- `private.email_worker_health()` no es legible con el rol de solo lectura
  `[NO VERIFICADO]`; el primer correo de alta lo confirma en la QA humana.

Mercado Pago para la QA humana:

- Aplicación elegida por el propietario: `1941001846461879` (la del token de
  Vercel).
- `MERCADOPAGO_WEBHOOK_URL` de Production pasó a
  `https://www.chelipe.com/api/webhooks/mercadopago` y se redesplegó
  Production. La variable estaba compartida con Preview; Preview conserva el
  valor anterior en una variable propia. El propietario cambió la URL
  del panel de Mercado Pago el 21-dic. La variable se eliminó de Vercel el 22-dic,
  cuando el código dejó de usarla (#332).
- Worker de reconciliación: apagado para esta prueba por decisión del
  propietario; un pago pendiente solo cambia de estado al llegar el webhook.

Resultado: la compra sandbox quedó confirmada el 21-dic y el propietario cerró la QA
humana general el 22-dic, sin resultado por escenario. Lo publicado después está en
[current-state](../current-state.md#mercado-pago--2026-12-22).

Riesgo residual post-O2: `webhook_worker_url` y `billing_worker_url` de Vault
apuntan a `project-a89lv.vercel.app` (mismo Production). Moverlos a
`www.chelipe.com` exige comprobar antes que el Security Checkpoint de Vercel no
bloquee las llamadas de `pg_net`.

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

## Lote 4 — diagnóstico parcial (17-dic)

- O2T-06 resuelto en diagnóstico (ver tabla). La CSP efectiva de Preview,
  tomada del reporte de Sentry, no contiene `unsafe-eval`: `script-src 'self'`
  con nonce, `object-src 'none'`, `frame-ancestors 'none'`, `base-uri 'self'`,
  `form-action 'self'`, `upgrade-insecure-requests` y reporte a Sentry.
- Headers de Production por `curl`: no verificados. `www.chelipe.com`
  respondió 429 a `curl` tras las corridas del día (límite del firewall de
  Vercel para clientes no navegador); se reintenta tras el reinicio con
  Playwright (Lote 6).
- Pendiente tras el reinicio: cookies con sesión en contexto controlado y
  avisos de PostgREST (O2T-15).

## Recorrido de tareas T01–T15 (22-dic)

Recorrido de la [definición de tareas](../exec-plans/completed/2026-12-17-o2t-cierre-tecnico.md#definición-de-tareas)
con la evidencia ya registrada en este informe y en el plan.

| Tarea   | Resultado | Evidencia y reserva                                                                                                                                                        |
| ------- | --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T01–T04 | Cumplida  | Lote 1a. Preview comparte el backend de Supabase por decisión del propietario (ENV-09). O2T-03 queda opcional                                                              |
| T05–T06 | Cumplida  | Lote 1b. 211 migraciones en Cloud al 22-dic. H14/B09 contenido con la opción A; la opción C es requisito del primer endpoint real                                          |
| T07–T08 | Cumplida  | Lote 3. Resend 11/11 entregados; Google entra a la cuenta existente. MFA TOTP sin evidencia humana propia                                                                  |
| T09     | Cumplida  | Lotes 2 y 5. Solo laboratorio, sin datos de campo. LCP móvil del banner → O3                                                                                               |
| T10     | Cumplida  | Lote 6. E2E y axe en verde; 192 cargas locales sin hallazgos                                                                                                               |
| T11     | Parcial   | Lote 4. Headers sin hallazgos y cookies `Secure` publicadas (#327); falta ver el flag en Production con sesión (O2T-22). ZAP diferido a O3/O4 por decisión del propietario |
| T12     | Cumplida  | Lote 1c. Release verificada en eventos de Production (O2T-05)                                                                                                              |
| T13     | Cumplida  | Lote 2. Browser Mode, fast-check y Stryker diferidos a O3/O4                                                                                                               |
| T14     | Cumplida  | Este informe, el plan y `current-state.md` hacen de informe final; no se redactó un documento aparte de 14 puntos                                                          |
| T15     | Cumplida  | GitHub y Drive al día (documentos 00, 02 y 08 y planilla). Linear sin issues de O2                                                                                         |

Tras la última revisión se publicaron #339 (`45972f4`) y #340 (`fd89dc9`), que
corrigen avisos de domutils, es-toolkit, postcss-selector-parser y parse5. No
quedan alertas de Dependabot abiertas.

Comprobado el 22-dic en Supabase Cloud: 10 tareas programadas activas, sin fallos
en 24 horas, y 360 respuestas `200` sin errores en 6 horas.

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
