# O2-T — Cierre técnico autónomo previo a aceptación funcional

Estado: **revisión 3 (ajustes de continuación aprobados 17-dic); lotes 0–7 cerrados y QA humana general cerrada por el propietario el 22-dic; criterios recorridos; falta su confirmación del cierre formal**. Fecha: 2026-12-17.

## Objetivo

Dejar O2 técnicamente preparado para una única pasada de aceptación humana, sin
iniciar O3 ni ampliar alcance. Cada lote termina con disposición registrada
(cerrado / diferido / bloqueado por autorización) y punto de control, de modo
que una interrupción no deja trabajo a medias. No se generan planes adicionales:
este archivo es el único plan y respaldo de O2-T.

## Baseline verificado (solo lectura, 2026-12-17)

- `origin/main` = `6e34fb5` (#309): coincide con el baseline histórico; no hay
  commits posteriores.
- Checkout local en `chore/o28-cloud-reset-script` con remoto `[gone]`
  (integrado como #309). Un solo worktree.
- Planes activos relacionados: `017-*`, `2026-12-01-entorno-qa-preview.md`,
  `2026-12-16-o28-*` (TEST-06, FIX-13 y FIX-14 declarados en
  `2026-12-16-o28-lote-ajustes-funcionales.md`, fila F13).
- `PROMPT-MAESTRO-ORQUESTADOR.md`, QA08, «Nube · Pasada limpia», ENV-01..12 y
  H14/B09 no están en el repo: viven en Google Drive y Linear `[NO VERIFICADO]`.
- MCP conectados: Vercel, Supabase, Sentry, PostHog, Linear, Drive, Cloudflare.
  No conectaron: GitHub MCP, Resend MCP, Playwright MCP (se usan `gh` CLI, panel
  de Resend y Playwright del repo).
- Consumo semanal observado: **87 % usado**, renovación 2026-12-19 00:00 UTC
  (18-dic 21:00 hora de Chile). La reserva objetivo del 20 % ya no es alcanzable;
  queda 13 %.

## Aprobaciones humanas vigentes (no repetir salvo regresión confirmada)

- Turnstile Cloud.
- OTP por correo **exclusivamente para login** (no confundir con confirmación de
  registro, que sí se verifica técnicamente en T07–T08).
- Login, logout y persistencia de sesión.
- Invalidación de sesión tras reset de Supabase y redirección al login.
- Aceptación visual general.
- Internacionalización en español, inglés, portugués y francés.
- Configuración del dominio Preview en Vercel.
- Aprobaciones anteriores: avatar, logo, organización, proyectos, editor
  Markdown, Robot, sesiones, Equipo y retoques visuales.

Estas aprobaciones se conservan en las fuentes maestras y no entran al guion de
QA humana final salvo regresión concreta o cambio material del contrato.

## Reglas transversales

- Solo lectura sobre Cloud salvo autorización explícita por acción.
- Nada de push/merge/deploy, dominios, branch protection, firewall, secretos ni
  config push sin autorización aplicable.
- No crear un segundo proyecto Supabase. No repetir reset ni auditorías
  históricas Cloud.
- Sin escaneos activos, exploración automatizada contra Cloud ni carga sin
  autorización específica. Sin envíos de correo redundantes.
- Un proceso pesado a la vez (16 GB RAM, Supabase Docker local).
- Modelo según complejidad, riesgo y coste (decisión del propietario,
  2026-12-17): **haiku** para lectura de documentos, extracción y procesamiento
  pequeño (Drive, Linear, logs, listados); **sonnet** para código, diagnóstico y
  revisiones; **opus** solo cuando la exigencia lo justifique. El agente
  principal es siempre el revisor final e integra los resultados. Máximo un
  especialista concurrente; sin delegación recursiva.
- Cada corrección: rama desde `main`, TDD, `pnpm typecheck && pnpm lint`,
  revisión focal independiente antes de commit.
- Una dependencia humana no bloqueante no detiene el lote: se registra la
  autorización requerida y se continúa con tareas independientes.
- No iniciar O3.

## Presupuesto y consumo

- Las estimaciones por lote (S ≈ 1–2 %, M ≈ 3–5 %, L ≈ 6 %+ del cupo semanal) son
  **aproximaciones no verificadas**.
- Al cerrar cada lote se registra el consumo real observable (`get_usage`) en la
  tabla de control de este archivo.
- No se compromete el cupo restante en tareas largas: los lotes L se ejecutan
  tras la renovación.
- Punto de corte duro: con ≤ 3 % restante se detiene, se registra el estado aquí
  y en Linear, y se reanuda desde el lote/sublote pendiente.

## Skills por lote

| Uso                             | Skill / agente                                                                                                 |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Arranque y disciplina           | `superpowers:using-superpowers`, `superpowers:executing-plans`                                                 |
| Diagnóstico (OAuth 400, fallos) | `superpowers:systematic-debugging`                                                                             |
| Correcciones de código          | `superpowers:test-driven-development`, `vitest`, `next-best-practices`                                         |
| Supabase (T05–T06)              | `supabase`, `supabase-postgres-best-practices`; agente `supabase-schema-architect` solo si hay delta de schema |
| Auth / Resend (T07–T08)         | `nextjs-supabase-auth`, `auth-implementation-patterns`                                                         |
| CI/CD / Vercel (T01–T04)        | `github-actions-templates`, `vercel-cli-with-tokens` (solo lectura)                                            |
| Lighthouse (T09)                | `cloudflare:web-perf`, `vercel-react-best-practices`, `seo-audit`                                              |
| Frontend (T10)                  | `e2e-testing-patterns`, `wcag-audit-patterns`, `accessibility-compliance`, `responsive-design`                 |
| Seguridad (T11)                 | agente `security-auditor` (una pasada focal), `secrets-management`                                             |
| Herramientas (T13)              | `javascript-testing-patterns`, `architecture-decision-records`                                                 |
| Revisión de cambios             | `superpowers:requesting-code-review` → agente `senior-code-reviewer` o `/code-review`                          |
| Cierre                          | `superpowers:verification-before-completion`, `superpowers:finishing-a-development-branch`                     |
| Docs maestros (T14–T15)         | `anthropic-skills:google-workspace` (Drive/Sheets), Linear MCP, `gh`                                           |

## Definición de tareas

| ID      | Alcance                                                         | Lote      |
| ------- | --------------------------------------------------------------- | --------- |
| T01–T04 | GitHub, Vercel, CI/CD, contrato Preview/Production (ENV-01..12) | 1a        |
| T05–T06 | Supabase: delta de migraciones, servicios, FIX-13/14, H14/B09   | 1b        |
| T07–T08 | Resend y Auth, incluido Google OAuth                            | 3         |
| T09     | Lighthouse (O2.5)                                               | 2 y 5     |
| T10     | Calidad frontend automatizada                                   | 6         |
| T11     | Seguridad dinámica (O2.6)                                       | 4         |
| T12     | Observabilidad y correlación                                    | 1c        |
| T13     | Herramientas avanzadas (O2.7)                                   | 2         |
| T14     | Documentación y trazabilidad técnica                            | cada lote |
| T15     | Coordinación operativa en GitHub, Linear y Google Drive         | cada lote |

**Entregables transversales** (no son tareas T): informe final consolidado de 14
puntos y guion único de QA humana. Se construyen de forma incremental al cerrar
cada lote.

## Lotes, ordenados por costo y valor

### Lote 0 — Preparación (S)

1. Verificar árbol limpio y que #309 está integrado en `main`; cambiar a `main` y
   actualizar. Borrar la rama local `[gone]` es secundario y no bloquea
   (`git branch -d` falla con squash merge; si hace falta `-D`, lo ejecuta el
   propietario cuando quiera).
2. Leer solo las secciones pendientes de: PROMPT-MAESTRO, documentos maestros 00,
   01 y 02, QA08, «Nube · Pasada limpia», ENV-01..12, H14/B09 (Drive) y las issues
   abiertas de O2 en Linear.
3. Construir la matriz T01–T15 con estado previo y evidencia reutilizable, para no
   repetir verificaciones.

Salida: matriz de partida en este archivo. Cierra la «lectura obligatoria».

### Lote 1a — GitHub, Vercel y CI/CD, solo lectura (M) · T01–T04

Contrato efectivo Preview / Production:

- `main` como única rama Production; dominio canónico `www.chelipe.com` y
  comportamiento de apex/alias.
- Preview individual por rama y por PR.
- Correspondencia exacta PR → SHA → run de CI → deployment Vercel (verificar con
  #309 y PR recientes como evidencia; no crear commits artificiales).
- Rama o mecanismo efectivo asociado a `preview.chelipe.com` (rama `staging`,
  deployment fijo o alias manual).
- Variables Production y Preview por nombre y alcance, sin revelar valores.
- Restricciones de escritura sobre Supabase Cloud compartido desde Preview;
  callbacks Auth por entorno; ausencia de cron/workers duplicados.

Revisión focal de CI/CD (reutilizando evidencia existente):

- `concurrency` y cancelación de ejecuciones obsoletas, `timeout-minutes`,
  `permissions` mínimos, Actions externas fijadas, caché de dependencias,
  artefactos y retención.
- Branch protection y checks obligatorios, incluida la agregación.
- Dependabot, CodeQL, smoke nocturno y resultado de TEST-06.

Salida: disposición ENV-01..12 y autorizaciones necesarias. Cero cambios.

### Lote 1b — Supabase, solo lectura (M) · T05–T06

- Comparar el **conjunto exacto de versiones** de migraciones locales vs remotas
  (no solo el total de 203): faltantes, sobrantes y desorden.
- Espejo declarativo `supabase/schemas/*.sql` vs migraciones del delta; coherencia
  de `config.toml` y remotes.
- Estado operativo de Auth, Storage, Realtime, Edge Functions, Cron, Queues,
  Vault, Data API, advisors (security/performance) y logs.
- FIX-13 y FIX-14: verificar contra la config efectiva de Cloud (el registro
  indica config push ejecutado) **antes** de proponer cualquier cambio.
- H14/B09: estado actual del worker, consumidores, necesidad funcional y decisión
  mantener/diferir con solución o contención proporcional. No restaurar bearer en
  reglas de firewall. No confundir webhooks salientes con los entrantes de
  Mercado Pago.
- Script y runbook de reconstrucción Cloud: solo revisión de coherencia, sin
  ejecutar.

Salida: disposición T05–T06 y propuesta H14/B09. Cero cambios.

### Lote 1c — Observabilidad, solo lectura (S–M) · T12

- Correlación disponible entre Vercel, Sentry, Supabase, Resend, PostHog y GitHub:
  environment, release/SHA, requestId/userId cuando existan.
- Sentry: environment y release en eventos recientes. PostHog: ingesta por
  entorno. Logs de Vercel, Supabase y Edge Functions.
- Sanitización de secretos y PII en logs.
- Eventos sintéticos solo si faltan datos y marcados como QA. No se introduce una
  arquitectura nueva de tracing.

### Lote 2 — Herramientas y baseline Lighthouse exploratorio (S) · T13, T09

Disposición de herramientas:

| Herramienta                    | Disposición                                      |
| ------------------------------ | ------------------------------------------------ |
| Lighthouse                     | Adoptar ahora como baseline                      |
| Nu HTML Checker                | Piloto focal condicionado a hallazgos            |
| ZAP Baseline                   | Piloto focal condicionado, preferentemente local |
| Lighthouse CI                  | Evaluar en O3                                    |
| Vitest Browser Mode            | Evaluar en O3                                    |
| fast-check                     | Solo para invariantes concretas identificadas    |
| Stryker                        | Diferido                                         |
| Vitest, Playwright, axe, pgTAP | Se mantienen                                     |

Baseline exploratorio: una pasada de PageSpeed Insights sobre Home y Pricing
(móvil) para detectar problemas gruesos y confirmar que se mide la ruta real y no
un challenge. Revisar si `lighthouse` ya está disponible en el repo antes de
pedir una descarga.

### Lote 3 — Auth y Resend (M) · T07–T08

- **Google OAuth `400 redirect_uri_mismatch`**: diagnóstico con la URI efectiva
  observada en la redirección real (parámetro `redirect_uri` enviado a Google) y
  el client ID configurado en Supabase Auth. No asumir acceso a Google Cloud
  Console: preparar la corrección exacta (cliente, URI a agregar) para el
  propietario.
- Config Auth efectiva local y Cloud: SMTP custom, flags, redirect URLs por
  entorno, confirmación de registro, OTP de login, recuperación de contraseña,
  cambio de correo, invitaciones, MFA TOTP y métodos no ofrecidos en Free.
- Resend con evidencia: configuración SMTP, dominio, DNS SPF/DKIM/DMARC (Cloudflare
  solo lectura), remitentes, rate limits, logs y estados de entrega, cola de
  correo. Plantillas e i18n vía tests existentes. Sin envíos redundantes.
- Separar verificación técnica de la aceptación humana de recepción y experiencia
  de correo.

### Lote 4 — Seguridad dinámica (S–M) · T11

- Headers sin sesión (CSP, HSTS, X-Frame-Options, Referrer-Policy, etc.),
  redirects http→https y apex→www, páginas de error sin información sensible.
- Cookies autenticadas mediante contexto controlado; `curl -I` no basta para
  validar sesiones. Orden: local con Supabase Docker → `preview.chelipe.com`
  (entorno de test) → Production solo con inicio de sesión hecho por el
  propietario en el navegador e inspección de flags por el agente.
- Permisos efectivos y regresiones de authn/authz con los tests existentes.
- ZAP Baseline preferentemente local. Nada de exploración automatizada contra
  Cloud sin autorización.
- Pasada focal de `security-auditor` solo sobre hallazgos concretos.

### Lote 5 — Lighthouse completo (M) · T09

- PageSpeed Insights para rutas públicas (Home, Login, Registro, Pricing), móvil y
  desktop, laboratorio y campo (CrUX si hay datos), diferenciando ambos.
- Lighthouse local controlado cuando aporte reproducibilidad (incluido dashboard
  autenticado si es viable), con varias corridas y mediana cuando haya ruido.
- Métricas: Performance, Accessibility, Best Practices, SEO, LCP, CLS, TBT, FCP,
  Speed Index.
- Verificar en cada medición que se mide la ruta real y no un challenge.
- No perseguir 100. Corregir solo defectos focales de bajo riesgo; lo estructural
  de Next.js va a O3 y lo frontend amplio a O4.

### Lote 6 — Calidad frontend automatizada (L) · T10

- Revisar primero las pruebas existentes y las claves oficiales de test de
  Turnstile (siempre pasan) para habilitar E2E local; no asumir que Turnstile lo
  impide.
- Orden de ejecución: CI → local con Supabase Docker → Preview solo si hace falta.
- Medir solo deltas automatizables: overflow, responsive, hidratación, recursos
  4xx/5xx, navegación, semántica, teclado y foco, axe, contraste, estados
  loading/error/empty, 4 idiomas, claro/oscuro.
- Conserva la aceptación visual del propietario; sin rediseños ni matrices
  completas sin delta.

### Lote 7 — Correcciones e integración (M–L)

- Rama `fix/o2t-*` con las correcciones focales confirmadas en los lotes 1–6,
  revisión independiente y CI verde. Push y PR con autorización.
- Cierre de los entregables transversales: informe final y guion único de QA
  humana (solo pruebas no cubiertas por automatización o evidencia).

## T14 / T15 en cada punto de control

Al cerrar cada lote, de forma progresiva y sin duplicar documentación:

- **T14**: actualizar la matriz y la tabla de control de este archivo; tocar
  `docs/current-state.md`, runbooks o ADR solo si el lote cambió hechos
  verificados.
- **T15**: GitHub conserva la evidencia técnica; Linear el estado operativo
  (actualizar issues existentes, sin duplicados); Google Drive las decisiones
  (00, 01, 02, QA08, planilla «Nube · Pasada limpia»), preservando aprobaciones e
  historial.

## Secuencia según el cupo

| Momento                     | Lotes                     | Por qué                                                   |
| --------------------------- | ------------------------- | --------------------------------------------------------- |
| Ahora (13 % restante)       | 0 → 1a → 1b → 1c → 2      | Solo lectura, alto valor, cada sublote cierra por sí solo |
| Si queda > 5 %              | 3 (diagnóstico OAuth)     | Desbloquea un cambio externo humano                       |
| Tras la renovación (19-dic) | 3 (resto) → 4 → 5 → 6 → 7 | Corridas largas y posibles correcciones                   |

## Matriz de partida (Lote 0, 2026-12-17)

Fuentes leídas (solo lectura, subagente haiku): PROMPT-MAESTRO-ORQUESTADOR.md
v1.0 (Drive, 16-dic); docs 00, 01 y 02 (por extracción de IDs, no completos);
doc **08 — Plan maestro de implementación y criterios de cierre** (es el que el
prompt llama «QA08»; no existe un archivo titulado QA08); planilla «Iroko · QA
local», pestañas «Nube · Pasada limpia» y «Plan de correcciones». No leído: doc
06 de Seguridad (referencia de H14/B09). Linear: **no hay issues de O2/O2-T**
(solo IRO-2..12 de plataforma de ingeniería y Robot).

La planilla todavía marca como pendientes varias pruebas que el propietario ya
aprobó el 17-dic (Turnstile Cloud O2.3, O2.4 visual, O2.8-14 sesión, O2.8-16 OTP,
i18n, dominio Preview). Rige la aprobación del propietario; la planilla se
actualiza en T15.

| Tarea   | Estado previo                                                                                                                                                                                                 | Qué queda para O2-T                                                                                                                          |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| T01–T04 | ENV-01..08, 11, 12 acreditados (A1, PR #303/#304). ENV-07: `preview.chelipe.com` → rama `staging`. ENV-09 riesgo aceptado (Preview comparte secret Supabase). ENV-10 acreditado según config, D6 no ejecutada | Revalidar solo deltas posteriores a #304 (SHA ↔ deployment de #309); revisión focal CI/CD del punto 6; TEST-06                               |
| T05–T06 | A2 aprobado: reset + config push 16-dic, `config diff` final vacío. FIX-13 hecho; FIX-14 hecho con métodos Cloud por confirmar                                                                                | Comparar set exacto de migraciones; estado operativo de servicios; confirmar métodos FIX-14; **H14/B09 abierto**                             |
| H14/B09 | WAF v8 retiró el grupo POST del worker de webhooks; el emisor legítimo recibe 429 (~360 en 6 h según 02). Falta canal autenticado. Bloqueado por decisión                                                     | Diagnóstico y propuesta de canal autenticado sin bearer en firewall (Lote 1b); decisión del propietario                                      |
| T07–T08 | O2.8-13/15/17 pendientes de recepción humana. FIX-11 abierto: el correo de cambio de email usa la misma redacción para la dirección anterior y la nueva                                                       | Evidencia técnica Resend/Auth; **FIX-11 es corrección de código** (Lote 7); separar verificación técnica de aceptación humana                |
| OAuth   | O2.8-18: 400 `redirect_uri_mismatch` el 16-dic. Retest 17-dic: el retorno completa, pero **login con Google creó una cuenta nueva** (NOK: login no debe dar de alta)                                          | Confirmar si el 400 quedó resuelto; diagnosticar el alta implícita (política de Supabase Auth vs flujo de la app) con `systematic-debugging` |
| T09     | O2.5 pendiente (C2), dependencias B4/B5 aprobadas                                                                                                                                                             | Lotes 2 y 5                                                                                                                                  |
| T10     | B1–B5, FIX-15, QA-F7, UX-SES aprobados. O2.8-05 pide revalidar 3 escenarios de «Salir del equipo»                                                                                                             | Lote 6 solo deltas; «Salir del equipo» con test automatizado si existe                                                                       |
| T11     | O2.6 (ZAP) pendiente, sin ejecución                                                                                                                                                                           | Lote 4                                                                                                                                       |
| T12     | O2.8-12 observabilidad pendiente (agente). O2.8-01 dominio/SHA/proyecto pendiente                                                                                                                             | Lote 1c                                                                                                                                      |
| T13     | O2.7 sin ejecución; el propietario decide diferidos                                                                                                                                                           | Lote 2 (disposición ya fijada en este plan)                                                                                                  |
| T14–T15 | Linear sin issues de O2; planilla desactualizada respecto de aprobaciones del 17-dic                                                                                                                          | Crear issues solo con autorización (no hay duplicados que evitar); actualizar planilla al cerrar cada lote                                   |
| Humano  | Pendientes del propietario fuera de O2-T técnico: O2.8-06 roles, O2.8-09 documentos privados, O2.8-11 Realtime/correo, O2.8-20 Mercado Pago sandbox, QA-OBS-15 campana, C4 cierre O2                          | Entran al guion único de QA humana si la automatización no los cubre                                                                         |

## Resultado Lote 1a (2026-12-17, solo lectura)

Fuentes: `gh` (runs, branch protection, deployments, alertas), `vercel inspect`
(CLI; el MCP de Vercel devuelve 403/404 para el team `pipec80-labs`) y lectura de
`.github/workflows/*.yml`.

| Verificación                    | Resultado                                                                                                                                                                                                                                                                                                                                      |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SHA ↔ CI ↔ deployment de `main` | `6e34fb5` (#309): CI, CodeQL y Documentation `success`; deployment GitHub «Production» de Vercel `success` (03:13Z); smoke del nightly sobre el mismo SHA `success` (09:05Z). **Acreditado**                                                                                                                                                   |
| Production                      | Solo `main` produce deployments Production; los Preview corresponden a ramas (`46ee9d6`, `312c249`). **Acreditado**                                                                                                                                                                                                                            |
| TEST-06 (nightly)               | 16-dic `failure` (`6c4c6be`, antes del ajuste) → 17-dic `success` en `6e34fb5`. **Cerrado**                                                                                                                                                                                                                                                    |
| Protección de `main`            | Checks requeridos `Quality`, `Build`, `E2E Status`, `Documentation`, `strict`; `enforce_admins` activo; sin force push ni borrado; 0 aprobaciones requeridas (flujo de un solo dueño). `Build` depende de todos los jobs de CI, así que agrega security, gitleaks, tests, DB, edge y E2E. **Acreditado**                                       |
| `preview.chelipe.com`           | Alias del último deployment de la rama `staging` (`dpl_CxxpKc5…`, 16-dic 18:05 CLT, alias `iroko-git-staging-…`). **Hallazgo:** `staging` (`8702fea`) va 3 commits atrás de `main` (#307, #308, #309): Preview no sirve el candidato actual                                                                                                    |
| Workflows                       | Todas las Actions fijadas por SHA (63 usos); `permissions` explícito en los 6 workflows; `timeout-minutes` en todos los jobs; caché pnpm; artefactos en CI y nightly. `concurrency` con cancelación en `ci.yml` y `docs.yml`; **falta** en `codeql.yml`, `nightly.yml` y `mercadopago-sandbox-acceptance.yml` (riesgo bajo: schedule/dispatch) |
| Seguridad del repo              | CodeQL 0 alertas abiertas; secret scanning y push protection activos. **Hallazgo:** 1 alerta Dependabot **crítica** `vite` 8.1.6 (GHSA-p4f5-76q4-ffq7, corregida en 8.1.7, scope development, vía vitest y `@vitejs/plugin-react`); los PR automáticos de seguridad para `vite` y `semver` fallan desde el 16-dic (log no disponible)          |
| PR abiertos                     | Ninguno                                                                                                                                                                                                                                                                                                                                        |
| Pendiente de 1a                 | Env vars por nombre y alcance, y dominios del proyecto: el MCP de Vercel no tiene acceso; se reutiliza ENV-05/06 (A1) y queda `[NO VERIFICADO]` hoy salvo que se use `vercel env ls` (lectura, CLI autenticado)                                                                                                                                |

Acciones derivadas (no ejecutadas):

1. ~~Sincronizar `staging` con `main`~~ **Hecho 2026-12-17** con autorización
   del propietario: merge `--no-ff` de `main` en `staging` (`24124fc`, árbol
   idéntico a `6e34fb5`), push a `origin/staging`; deployment Preview de Vercel
   `success` y `preview.chelipe.com` → `dpl_APi3FH4f5VyyNNR5bJcEfu1u2zUE`
   (13:29 CLT).
2. Subir `vite` a ≥ 8.1.7 (override exacto en `pnpm-workspace.yaml` o update de
   vitest) tras leer el advisory; diagnosticar por qué fallan los PR de
   Dependabot. Lote 7 (corrección rápida, alto valor).
3. Agregar `concurrency` a `codeql.yml`, `nightly.yml` y
   `mercadopago-sandbox-acceptance.yml`. Lote 7, opcional.

## Resultado Lote 1b (2026-12-17, solo lectura sobre `rgrxlygtmvavqzkjyywg`)

Fuentes: Supabase MCP (`execute_sql` de solo lectura, advisors, edge functions).

| Verificación      | Resultado                                                                                                                                                                                                                                                                                                                                                                                                          |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Migraciones       | **Set idéntico**: 203 versiones locales = 203 remotas, sin faltantes ni sobrantes (incluye `20261216130000_robot_import_activity` de #307). **Acreditado**                                                                                                                                                                                                                                                         |
| Edge Functions    | Solo `process-email-queue` v6 `ACTIVE` (`verify_jwt=false`, protegida por secret del worker). **Acreditado**                                                                                                                                                                                                                                                                                                       |
| Cron              | 11 jobs activos. En 24 h, 1 fallo en `cleanup-rate-limits`, `process-email-queue` y `process-webhook-deliveries`, todos a las 02:34–02:35Z del 17-dic (función/relación inexistente: ventana del reset). Sin fallos posteriores. **Acreditado**                                                                                                                                                                    |
| Queues            | `email_queue` (pgmq). Email worker: 360 llamadas `200` en 6 h. **Acreditado**                                                                                                                                                                                                                                                                                                                                      |
| Vault             | Solo nombres: `project_url`, `email_worker_secret`, `webhook_worker_url`, `webhook_worker_secret`, `billing_worker_url`, `billing_reconciliation_secret`. El worker de reconciliación de billing no tiene cron (sigue sin activar, coherente con 011)                                                                                                                                                              |
| Storage           | Buckets `avatars` y `org-assets` públicos; `documents` y `robot_configs` privados. Coherente con el diseño                                                                                                                                                                                                                                                                                                         |
| Realtime          | La publicación `supabase_realtime` **no tiene tablas**. Resuelto en 1c: la app usa Broadcast (`realtime.send`), no requiere tablas                                                                                                                                                                                                                                                                                 |
| Advisors security | Sin ERROR. 2 WARN `anon` SECURITY DEFINER (`check_request`, `get_active_plans`: públicas por diseño, pricing y pre-request); 62 WARN `authenticated` SECURITY DEFINER (patrón RPC del proyecto, ya dispuesto en la auditoría DB del 27-nov); 8 INFO RLS sin políticas en tablas sin acceso directo (patrón intencional); leaked password protection desactivada (función de plan pago, diferida por política Free) |
| FIX-13 / FIX-14   | Config push del 16-dic con `config diff` final vacío (fuente: planilla/08). Hoy no hay lectura directa de la config Auth (sin Management API en el MCP): métodos FIX-14 quedan para Lote 3 por comportamiento observable                                                                                                                                                                                           |
| Data API / logs   | Advisors performance y logs no consultados para ahorrar cupo; pasan a Lote 1c                                                                                                                                                                                                                                                                                                                                      |

### H14/B09 — diagnóstico

- `cron` `process-webhook-deliveries` corre **cada minuto** y ejecuta
  `private.process_webhook_deliveries()`, que hace `POST` incondicional al worker
  `…/api/internal/webhooks/worker` con bearer desde Vault.
- Resultado: **360 respuestas `429` en 6 h** (todas las del worker), por la regla
  WAF v8 de Vercel. El bearer nunca llega a la app.
- **No hay consumidores:** `public.webhook_endpoints` y `public.webhook_deliveries`
  están vacías. Hoy el worker no tiene trabajo que hacer: el bloqueo no causa
  pérdida funcional, solo ruido (y un 429 por minuto en logs y firewall).
- No son los webhooks entrantes de Mercado Pago (esos usan otra ruta).

**Decisión del propietario (2026-12-17): opción A**, implementada en el Lote 7.
B y C quedan documentadas como alternativas:

- **B (respaldo):** usar si A no puede aplicarse a tiempo o si, con A aplicada,
  el ruido 429 reaparece sin entregas pendientes. Reactivar con
  `cron.schedule('process-webhook-deliveries', '* * * * *', 'SELECT private.process_webhook_deliveries()')`.
- **C (definitiva):** obligatoria antes de habilitar el primer endpoint de
  webhooks real; con A aplicada, una entrega pendiente volvería a generar `POST`
  y chocaría con la regla WAF. Condición de retorno: primer consumidor real u O3.

Criterio de aceptación de A: 0 llamadas `429` del worker en 1 h con
`webhook_deliveries` vacía (`net._http_response`), test pgTAP verde que cubre
«sin pendientes → sin POST» y «con pendientes → POST», y espejo en
`supabase/schemas/` en el mismo commit.

Opciones evaluadas:

| Opción                              | Qué es                                                                                                                                                          | Pros / contras                                                                                                                |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| A. Contención (recomendada para O2) | Migración que hace que `process_webhook_deliveries()` salga temprano si no hay entregas pendientes (sin `POST`), con espejo en `supabase/schemas/` y test pgTAP | Elimina el ruido ya; cero cambios en firewall; el worker sigue listo. Requiere PR + aplicar migración en Cloud (autorización) |
| B. Diferir                          | `cron.unschedule('process-webhook-deliveries')` en Cloud y documentar reactivación                                                                              | Inmediato y reversible; deja la capacidad apagada hasta que haya endpoints                                                    |
| C. Canal autenticado                | Excepción WAF por ruta + firma HMAC (no bearer en la regla), o invocar el worker desde Supabase sin pasar por la regla                                          | Solución definitiva; más trabajo y cambio de firewall: O3 o cuando haya un consumidor real                                    |

## Resultado Lote 1c (2026-12-17, solo lectura)

Fuentes: Sentry MCP, PostHog MCP (`execute-sql`), Supabase MCP (advisors
performance), lectura de código. Realtime de 1b queda resuelto aquí.

| Verificación         | Resultado                                                                                                                                                                                                                                                                                                                                                                                                  |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sentry release/SHA   | Existe la release `6e34fb5…` (creada 03:13Z, igual que el deploy), pero **0 eventos llevan `release`**: los eventos de 7 días tienen `release=null`. La correlación evento → SHA no funciona. Causa probable: el SDK no fija `release` y la inyección del plugin depende de `sentryUploadAuthorized` (`next.config.ts:154`). Diagnosticar en Lote 7                                                        |
| Sentry environment   | `production` y `ci-smoke` correctos en eventos del SDK; 51 eventos sin `environment` son reportes CSP (`report-uri`), que no pasan por el SDK                                                                                                                                                                                                                                                              |
| Sentry issues        | **IROKO-5** «Blocked unsafe eval() 'script'» en `/es/dashboard`, 51 eventos, 1 usuario, 15→17-dic: algo del dashboard ejecuta `eval` y la CSP de producción lo bloquea (correcto), pero puede romper una función. Identificar en Lote 4 (T11). IROKO-B: smoke automatizado (esperado). IROKO-S: 2 eventos «unexpected response» en `/dashboard/org/settings` el 16-dic (ventana de deploys/reset; vigilar) |
| PostHog              | Ingesta activa: `www.chelipe.com` 269 eventos/7 d; **`localhost:3000` 70 eventos** van al mismo proyecto Cloud (ruido de desarrollo mezclado con datos reales; filtrable por `$host`); Preview 1 evento                                                                                                                                                                                                    |
| Realtime             | La app usa **Broadcast** desde la DB (`realtime.send` en notificaciones y anuncios; hooks `use-notifications`, `use-announcements`, `use-inbox-items`, `use-presence`): no requiere tablas en la publicación. **Acreditado por diseño**                                                                                                                                                                    |
| Advisors performance | Solo INFO: 59 índices sin uso (estadísticas recientes tras el reset; no actuar), 1 FK sin índice (`documents_project_account_fkey`), `private.rate_limits` sin PK. Ninguno bloquea O2                                                                                                                                                                                                                      |
| Vercel logs          | `[NO VERIFICADO]`: el MCP de Vercel no tiene acceso al team. Alternativa: `vercel logs` (CLI)                                                                                                                                                                                                                                                                                                              |
| Resend logs          | Pasa a Lote 3                                                                                                                                                                                                                                                                                                                                                                                              |

Acciones derivadas (no ejecutadas):

1. Propagar `release` (SHA) a los eventos de Sentry en servidor, edge y cliente.
   Lote 7, prioridad alta para correlación.
2. Identificar el origen de `eval` en `/es/dashboard` (IROKO-5). Lote 4.
3. Filtrar o separar eventos de `localhost` en PostHog (no inicializar en dev o
   usar otro proyecto). Lote 7, opcional.
4. Índice para `documents_project_account_fkey`: diferido a O3 (rendimiento, sin
   volumen hoy).

## Tabla de control

| Lote | Estado  | Consumo real observado                               | Disposición / notas                                                                                                                                                                                                                                                  |
| ---- | ------- | ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0    | Cerrado | Semanal 87 % → 88 % (subagente haiku ≈ 244 k tokens) | `main` = `6e34fb5`, #309 integrado; matriz de partida registrada; Drive/Linear sin cambios                                                                                                                                                                           |
| 1a   | Cerrado | Semanal 88 % → 88 % (5 h: 10 % → 13 %)               | Ver «Resultado Lote 1a». 3 hallazgos: `staging` atrasada, vite crítica, concurrency menor                                                                                                                                                                            |
| 1b   | Cerrado | Semanal 88 % → 89 % (5 h: 13 % → 20 %)               | Ver «Resultado Lote 1b». Migraciones idénticas; H14/B09 diagnosticado, opción A aprobada                                                                                                                                                                             |
| 1c   | Cerrado | Semanal 89 % → 90 % (5 h: 20 % → 23 %)               | Ver «Resultado Lote 1c». Release sin propagar a eventos; CSP `unsafe-eval` en dashboard                                                                                                                                                                              |
| 2    | Cerrado | Semanal 90 % → 91 % (5 h: 23 % → 37 %)               | T13 dispuesta. Baseline PSI 4 rutas × móvil/desktop en la auditoría (O2T-16 CLS signup, O2T-17 SEO auth). Pendientes 1a/1b/1c cerrados por CLI: env vars (O2T-13, O2T-14), Auth settings públicos, logs Supabase (O2T-15). OAuth 400 resuelto, sin cambios en Google |
| 3    | Cerrado | Semanal ~92 %                                        | O2T-09 reclasificado sin defecto (efecto del reset de Cloud, cronología en `auth_logs`); O2T-13 confirmado (Preview sin OTP); Resend verificado y 11/11 entregados; O2T-19 bienvenida OAuth; O2T-18 corregido                                                        |
| 4    | Cerrado | Sin registrar                                        | Headers de Production sin hallazgos; soft-404 (#326), cookies `Secure` (#327); O2T-15 benigno                                                                                                                                                                        |
| 5    | Cerrado | Sin registrar                                        | PSI con 3 corridas: O2T-16 no se reproduce, O2T-17 intencional, LCP del banner → O3                                                                                                                                                                                  |
| 6    | Cerrado | Sin registrar                                        | CI E2E/axe en verde; barrido local de 192 cargas sin hallazgos                                                                                                                                                                                                       |
| 7    | Cerrado | Sin registrar                                        | Fusionados #311, #312, #314 y #323–#329; #339 y #340 (dependencias)                                                                                                                                                                                                  |

## Estado y punto de reanudación (17-dic, cierre de jornada)

Fuente de hallazgos: `docs/audits/2026-12-17-o2t-cierre-tecnico.md`
(O2T-01..20). Notas pendientes de integrar en la rama `docs/o2t-lote4`. Espejo en
Drive: pestaña «O2-T estado» de la planilla «Iroko · QA local».

### Realizado

- Lotes 0, 1a, 1b, 1c, 2 y 3 cerrados (ver «Tabla de control»).
- `staging` sincronizada con `main` (`24124fc`) — O2T-01 corregido.
- PSI con API key: baseline de 4 rutas × móvil/desktop — O2T-12 resuelto.
- O2T-09 reclasificado: la «cuenta nueva» de Google fue efecto del reset de
  Cloud; un solo usuario, sin duplicados; URI de Google correcta.
- O2T-13 corregido: variables OTP en Preview (secret propio) y redeploy
  `dpl_Gb6bPNQ42F3Dz47HiqoQBAFpvvXS` Ready.
- O2T-18 corregido: 16 secrets sin uso borrados del environment `preview`
  de GitHub; environment y deployments intactos.
- Resend verificado: dominio, SPF/DKIM/DMARC, 11/11 envíos entregados.
- Paso 0: PR #310 (docs) mergeado. Paso 1: PR #311 (vite 8.1.7), alerta
  Dependabot #157 `fixed`, 0 alertas abiertas — O2T-02 corregido.
- Lote 4 parcial: causa del `eval` bloqueado = sonda de Zod 4 (O2T-06).
- Pasos 3 y 4: PR #312 (`71a7bb6`) — release de Sentry (O2T-05) y worker de
  webhooks sin POST ocioso (O2T-04); migración aplicada en Cloud y
  verificada; `pnpm supa:test` 1428/1428.
- O2T-06: PR #314 (`3cfc766`) — `z.config({ jitless: true })`, CSP sin
  cambios. Docs al día: PR #313 (`440bec7`) y #315 (`9c355cb`).
- Evidencia pendiente tras el deploy: 1 h sin 429 del worker (O2T-04),
  eventos de Sentry con release (O2T-05) e IROKO-5 sin eventos (O2T-06).

### Pendiente del propietario

- O2T-14: desactivar Development en la integración Supabase ↔ Vercel. Las siete
  credenciales se borraron el 22-dic con su autorización y pueden volver si la
  integración sigue activa en ese entorno.
- O2T-20: ver Usage → Fluid Active CPU en Vercel. El 22-dic autorizó bajar el
  monitor de Sentry de 60 a 300 s.
- O2T-22: ver `Secure` en la cookie `sb-` con sesión iniciada en Production.
- Confirmación visual de O2T-13: `preview.chelipe.com/es/login` debe mostrar
  solo correo + «Continuar».
- O2T-09 verificado por el propietario (21-dic): Google entra a la cuenta
  existente. Decidido: se acepta el alta implícita al usar Google en `/login`.

### Checklist de cierre O2 (acordado 18-dic)

Lista operativa acordada con el propietario. No sustituye la revisión de los
criterios de aceptación de este plan, que se recorre ítem por ítem al final.

- [ ] Parcial. Revisar consumo de Vercel por ruta (O2T-20): el propietario lo
      consulta en el dashboard (MCP 403). 22-dic: monitor de Sentry de 60 a 300 s.
- [x] Verificar O2T-04, O2T-05 y O2T-06 después del deploy. 18-dic: O2T-04
      verificado (6 h, 360 × 200, 0 × 429). O2T-05 verificado el 22-dic: dos
      eventos de Production (IROKO-V) llevan la release `67c8f14`.
      O2T-06 verificado: `staging` sincronizada (`86664be`) y visita real a
      `preview.chelipe.com/es/login` sin eventos nuevos en IROKO-5. O2T-13
      verificado por el propietario: el login de Preview muestra solo correo
      y «Continuar».
- [ ] Parcial. O2T-14: siete credenciales borradas de Development el 22-dic con
      autorización del propietario; falta ajustar la integración de Supabase.
- [x] PR B: bienvenida Google (O2T-19), FIX-11 (O2T-10) y PostHog (O2T-07).
      PR #325 mergeado 21-dic; migración `20261221120000` y plantilla de
      cambio de email publicadas en Cloud (`db push` y `config push` autorizados).
- [x] Lote 4: PostgREST (O2T-15), headers de Production y cookies. O2T-15
      benigno; soft-404 corregido (#326, O2T-21); cookies `Secure` en Vercel
      (#327, O2T-22; falta ver el flag en Production con sesión real).
- [x] Lote 5: Lighthouse contra el baseline, CLS (O2T-16) y SEO (O2T-17).
      CLS no se reproduce; SEO 63 intencional; LCP móvil del banner → O3.
- [x] Lote 6: Playwright, axe, revisión visual de Preview y formulario OTP
      (O2T-13). CI E2E/axe en verde y barrido local de 192 cargas sin hallazgos.
- [x] Integrar: CI verde, migraciones con paridad local/Cloud
      (`supabase migration list --linked`) y `staging` sincronizada. 21-dic:
      `main` `7040ed0` (Next 16.5.3, #323–#329), paridad completa hasta
      `20261221120000`, `staging` sincronizada con `main`. Correo OTP solo con
      código (#328, O2T-23) y lint sin advertencias (#329).
- [x] Documentación: repo (`current-state.md`, auditoría, consumo por lote,
      riesgos residuales), Drive y Linear (con autorización). 21-dic: auditoría,
      matriz de capacidades de auth (`system-overview.md`) y hoja de Drive
      actualizadas; Linear sin issues de O2. 22-dic: Mercado Pago y suscripciones
      en el repo (#333, #336, #339), la hoja y los registros de Drive 00, 02 y 08.
      El estatus final está en la sección 14 del documento 00.
- [x] Reset de Supabase Cloud antes de la QA humana (pedido por el
      propietario el 18-dic; motivo confirmado y ejecución autorizada el 21-dic:
      pasada limpia en Vercel y Supabase Cloud, incluida la compra sandbox de
      Mercado Pago). Hecho el 21-dic con
      `docs/runbooks/supabase-cloud-restore.md`: 205 migraciones con paridad,
      0 usuarios, 4 buckets, 10 cron, 6 secretos de Vault, 5 planes y
      `config diff` vacío. La prueba de humo de login queda dentro de la pasada
      humana (Turnstile impide el alta automatizada).
- [x] Una única pasada de QA humana. El propietario la dio por cerrada el 22-dic:
      contraseña, correo, invitaciones, roles y compra sandbox. Sin resultado por
      escenario; no equivale a un aprobado individual de cada uno.
- [x] Recorrer los criterios de aceptación del plan ítem por ítem: ver
      [T01–T15](../../audits/2026-12-17-o2t-cierre-tecnico.md#recorrido-de-tareas-t01t15-22-dic).
- [ ] Cerrar formalmente O2. El registro operativo 02 recoge el 22-dic la
      autorización del propietario para pasar a O3; falta su confirmación
      explícita del cierre. O2T-14, O2T-20 y O2T-22 quedan como seguimiento.

Riesgos residuales a registrar al cierre: H14 opción C (entrega autenticada de
webhooks, requisito antes del primer endpoint real), O2T-03 (opcional), O2T-08
(vigilar), O2T-11 (diferido a O3) y O2T-20 si el consumo sigue cerca del
límite.

### Por hacer (tras el reinicio de cupo, 18-dic 21:00 Chile) — orden rev. 3

| #   | Trabajo                                     | Prioridad | Entrega                                                                                                                                    |
| --- | ------------------------------------------- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| 0   | PR de `docs/o2t-cierre-tecnico` a `main`    | Alta      | **Hecho**: PR #310 mergeado (`1df6206`)                                                                                                    |
| 1   | Vite ≥ 8.1.7 y alerta Dependabot (O2T-02)   | Crítica   | **Hecho**: PR #311 (`2c54b83`); alerta #157 `fixed`                                                                                        |
| 2   | Lote 4: seguridad y CSP (O2T-06, O2T-15)    | Alta      | **Parcial 17-dic**: causa del `eval` = sonda de Zod 4 (corregido en PR #314, `3cfc766`); faltan headers de Production, cookies y PostgREST |
| 3   | H14/B09 opción A (O2T-04)                   | Alta      | **Hecho**: PR #312 (`71a7bb6`); migración aplicada en Cloud                                                                                |
| 4   | Sentry release/SHA (O2T-05)                 | Alta      | **Hecho**: PR #312 (`71a7bb6`)                                                                                                             |
| 5   | Auth y correo: O2T-19, FIX-11 (O2T-10)      | Alta      | PR B (producto)                                                                                                                            |
| 6   | PostHog: separar Development/QA (O2T-07)    | Media     | PR B                                                                                                                                       |
| 7   | Lote 5: Lighthouse «después» y CLS (O2T-16) | Media     | 3 corridas, mediana vs baseline del 17-dic                                                                                                 |
| 8   | Lote 6: QA automatizada (Playwright + axe)  | Alta      | Incluye comprobación visual de Preview                                                                                                     |
| 9   | Integración, CI y Preview                   | Alta      | `staging` sincronizada                                                                                                                     |
| 10  | Documentación y cierre técnico              | Alta      | `current-state.md`, Drive, Linear, guion                                                                                                   |
| 11  | QA humana consolidada                       | Final     | Una sola pasada                                                                                                                            |

Cupo: asegurar 0–6; 7–11 con lo que quede; corte duro al 3 % semanal.

## Ajustes de continuación (rev. 3, aprobados 17-dic)

Se conservan el plan y la evidencia de los lotes 0–3; no se repiten
diagnósticos cerrados. Un único plan, una auditoría consolidada y una única
pasada humana final. No se inicia O3.

1. **Vite primero** (O2T-02): PR propio; el cierre se acredita cuando
   Dependabot marca la alerta `fixed` tras el merge. Revisar por qué fallaban
   sus PR antes de actualizar.
2. **H14/B09** (O2T-04): tras la opción A queda contenido y diferido. No se
   declara operativa la entrega de webhooks hasta el canal autenticado
   (opción C). Verificar entregas elegibles y tiempos de reintento con pgTAP.
3. **O2T-14**: identificar consumidores de las credenciales Cloud en
   Development. Si provienen de la integración Supabase ↔ Vercel, la retirada
   se hace quitando Development en la integración (borrarlas a mano se
   resincroniza). Development queda asociado a Supabase Docker.
4. **O2T-19**: bienvenida uniforme por creación efectiva de cuenta,
   independiente del proveedor, idempotente en base de datos (marca
   `welcome_sent_at` o encolado desde el alta en `email_queue`); nunca en
   logins recurrentes.
5. **O2T-07**: separar la analítica de Development y QA en PostHog.
6. **O2T-17**: respetar `noindex` intencional; no se elimina para subir
   Lighthouse.
7. **O2T-06**: identificar el origen del `eval`; prohibido relajar CSP con
   `unsafe-eval`.
8. **Preview visual**: Playwright contra `preview.chelipe.com` mediante
   workflow manual en GitHub Actions con `VERCEL_AUTOMATION_BYPASS_SECRET`.
9. **Identidad OTP/Google**: verificar por UUID y `auth.identities`, y con un
   usuario de prueba para OTP; Google no se automatiza, queda un login en la
   pasada humana final.
10. Correcciones antes de la última pasada de Lighthouse y QA; antes = baseline
    del 17-dic, después = mediana de 3 corridas.
11. Autorizaciones y decisiones reconciliadas (secciones siguientes).
12. Consumo registrado por lote con lo observable (porcentaje semanal y de 5 h,
    tokens de subagentes), sin atribuciones no demostradas.
13. GitHub, Linear y Drive se actualizan según las autorizaciones vigentes.

## Autorizaciones (reconciliadas rev. 3)

Resueltas el 17-dic (no se vuelven a pedir): redirect URI de Google (correcta,
sin cambios); decisión H14/B09 (opción A); API key de PSI (sustituye
`npx lighthouse`); sincronizar `staging`; push de la rama de docs; borrar
secrets del environment `preview` de GitHub; variables OTP en Preview y
redeploy; escritura en la planilla de Drive (pestaña «O2-T estado»).

Pendientes, se piden en su momento:

1. Merge del PR de docs y de cada PR de correcciones.
2. Aplicar la migración de H14 en Cloud.
3. Retirada de credenciales de Development (O2T-14) en Vercel o en la
   integración.
4. Workflow manual de Playwright contra Preview, si requiere cambios en CI.
5. Imagen Docker de ZAP (solo si el Lote 4 la necesita).
6. Escritura en documentos maestros de Drive (00, 01, 02, 08) y en Linear.
7. Opcional: borrar la rama local `chore/o28-cloud-reset-script`.

## Dónde se guarda cada cosa (continuidad)

Según `docs/exec-plans/README.md`, `docs/audits/README.md` y `docs/index.md`:

| Contenido                                          | Ubicación                                                                                                       |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Este plan, matriz T01–T15 y tabla de control       | `docs/exec-plans/active/2026-12-17-o2t-cierre-tecnico.md` (se mueve a `completed/` solo con DoD cumplido)       |
| Evidencia por subsistema                           | Auditoría fechada existente del subsistema; un rerun no crea archivo nuevo                                      |
| Evidencia e informe consolidado O2-T               | `docs/audits/AAAA-MM-DD-o2t-cierre-tecnico.md` (un solo archivo, creado al cerrar el primer lote con hallazgos) |
| Estado verificado                                  | `docs/current-state.md`, solo con hechos nuevos                                                                 |
| Procedimientos operativos                          | `docs/runbooks/` existentes (`supabase-cloud-restore.md`, `email-queue.md`, `sentry-tunnel-smoke.md`, …)        |
| FIX y correcciones de QA                           | `docs/quality/iroko-qa-corrections-tracker.md` y `active/freeze-remediation-register.csv`                       |
| Guion único de QA humana                           | `docs/quality/manual-qa-handoff.md` / `manual-qa-register.md`                                                   |
| Decisiones durables (p. ej. H14/B09, herramientas) | ADR en `docs/adr/` solo si la decisión es estructural; si no, en este plan                                      |
| Enlaces de entrada                                 | `docs/index.md` y `docs/exec-plans/README.md` (ya enlazan este plan)                                            |

No se escribe en `docs/modules/`, `docs/local/` ni `docs/private/` (no son
fuentes públicas del repo). Drive y Linear reciben el resumen; el repo conserva
la evidencia técnica.

## Decisiones abiertas

Ninguna. El cierre formal de O2 espera la confirmación del propietario.

Resueltas: O2T-14 (credenciales retiradas de Development, 22-dic), O2T-20 (monitor
de Sentry a 300 s, 22-dic), C3 (ZAP, Browser Mode, fast-check y Stryker a O3/O4),
O2T-13 (Preview muestra solo correo y Continuar, verificado el 18-dic),
O2T-09 (Google entra a la cuenta existente, verificado el 21-dic), O2T-19 (bienvenida uniforme e idempotente), O2T-17 (respetar
`noindex`), O2T-06 (sin `unsafe-eval`), selección de modelos.
