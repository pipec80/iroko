# Plan: Iroko funciona fuera de Vercel (IRO-26)

Fecha: 2026-12-31. Partida: `16fbcc5`. Rama: `fix/iro-26-outside-vercel`.

**Objetivo:** `pnpm build && pnpm start` sin variables de Vercel y detrás de
HTTPS sirve la app completa. En Vercel, el único cambio es que HSTS deja de
enviar `preload`.

## Restricciones

- Sin dependencias nuevas, sin `middleware.ts`, sin `any` ni `console.log`.
- Toda variable nueva se declara en `src/env.ts`, es opcional y se documenta en
  `.env.example`. Sin configurar, conserva el comportamiento actual en Vercel.
- La IP del cliente falla cerrada: nunca se lee `X-Forwarded-For` ni `Forwarded`.
- Sin escrituras en Supabase Cloud, Vercel ni Mercado Pago.

## Variables nuevas

| Variable                          | Uso                                                      | Sin configurar                          |
| --------------------------------- | -------------------------------------------------------- | --------------------------------------- |
| `TRUSTED_CLIENT_IP_HEADER`        | Cabecera con la IP que sobrescribe el proxy del servidor | API y Contacto cerrados fuera de Vercel |
| `HSTS_PRELOAD`                    | Agrega `preload` a HSTS                                  | Sin `preload`                           |
| `NEXT_PUBLIC_APP_ENV`             | Entorno (`production` o `preview`) fuera de Vercel       | `local`, sin analítica                  |
| `SENTRY_ORG`, `SENTRY_PROJECT`    | Destino de los source maps                               | `iroko`                                 |
| `SENTRY_UPLOAD_GITHUB_REPOSITORY` | Repositorio autorizado a subirlos                        | `pipec80/iroko`                         |
| `SENTRY_UPLOAD_VERCEL_PROJECT_ID` | Proyecto de Vercel autorizado a subirlos                 | El de Iroko                             |

`POSTHOG_HOST` ya existe: pasa a decidir también los rewrites de `/ingest` y la
dirección de la interfaz.

## Tareas

Cada una: prueba que falla por la razón correcta, arreglo, pruebas del área y commit.

### 1. HTTPS decide la cookie y la CSP; HSTS sin `preload`

- `src/lib/config/site-origin.ts`: `isHttpsOrigin(origin: string | undefined): boolean`.
- `src/lib/supabase/cookie-options.ts`: `secure` sale de `SITE_URL` en el
  servidor y de `window.location.protocol` en el navegador, donde `SITE_URL` no existe.
- `src/proxy.ts`: `CspOptions.httpsSite` decide `upgrade-insecure-requests`;
  `HSTS_PRELOAD` decide `preload`; `includeSubDomains` se mantiene.
- Pruebas: `cookie-options.test.ts`, `proxy.test.ts`, `site-origin`.

### 2. IP de confianza configurable

- `src/lib/request-client-ip.ts`: en Vercel, igual que hoy. Fuera, lee solo
  `TRUSTED_CLIENT_IP_HEADER` y exige una única IP válida.
- `src/env.ts` rechaza `x-forwarded-for` y `forwarded`: son listas que el
  cliente puede iniciar, y `next start` conserva la que llega.
- El registro explica una vez por ruta cargada si falta la variable o si la cabecera
  no trae una IP válida. Nunca escribe el valor recibido.
- Pruebas: `request-client-ip.test.ts` (nueva), admisión de API y de Contacto.

### 3. Servicios de terceros

- Analytics y Speed Insights solo se montan con `NEXT_PUBLIC_VERCEL_ENV`.
- `src/lib/deployment-environment.ts`: una sola función decide el entorno para
  PostHog y Sentry: primero Vercel, después `NEXT_PUBLIC_APP_ENV`, si no `local`.
- `src/lib/analytics/posthog-hosts.ts`: direcciones de assets y de interfaz a
  partir de `POSTHOG_HOST` (`us`, `eu` o servidor propio).
- `src/lib/sentry-build-policy.ts` recibe el repositorio y el proyecto autorizados.
- La prueba E2E de Vercel Analytics pasa a comprobar que fuera de Vercel no se
  pide ningún archivo suyo. El corte tras retirar el consentimiento, con el SDK
  real, queda cubierto en Vitest.

### 4. Supabase Cloud con una sola fuente

- `scripts/supabase-cloud-bootstrap.mjs` deja de fijar la referencia, el
  remitente y los nombres de secretos: los lee del bloque `[remotes.<nombre>]`.
- El comprador edita solo ese bloque de `supabase/config.toml`. Los valores que
  no son secretos quedan escritos ahí, no en `env(...)`: así `config diff` los
  muestra y un `config push` sin variables cargadas no publica un valor vacío.

### 5. Origen público detrás de un proxy

Lo encontró la revisión y se reprodujo con `next start`: `request.url` lleva la
dirección del servidor de Node.js. El retorno de OAuth y la suplantación vencida
redirigían a `localhost`, y el cierre de sesión por formulario respondía 403.

- `src/lib/config/public-origin.ts`: `publicOrigin(request)` devuelve `SITE_URL`
  fuera de Vercel y el origen de la petición en Vercel, para que los previews
  sigan en su propio host.
- Lo usan `auth/callback`, `auth/logout` e `impersonation/expire`.

### 6. Motivo de `cacheComponents: false` y documentación

- Se conserva `false`. El motivo vigente es el nonce: la guía de CSP de Next.js
  dice que Partial Prerendering es incompatible porque los scripts del shell
  estático no tienen acceso al nonce.
- `.env.example` y `docs/runbooks/independent-installation.md`.

## Sin cambios: `no-store`

Las rutas `/[locale]/auth/*` ya responden `private, no-store` con `next start`,
sin `vercel.json`. Se comprueba de nuevo al cerrar.

## Aceptación

- [x] Detrás de HTTPS local, la cookie de sesión lleva `Secure`.
- [x] Con la cabecera configurada, `/api/v1/account` responde y Contacto envía.
- [x] Sin la cabecera, ambos fallan cerrados y el registro dice qué configurar.
- [x] El retorno de OAuth y el cierre de sesión usan el dominio público.
- [x] Al aceptar cookies no se pide ningún archivo de Vercel.
- [x] Por HTTP no se envía `upgrade-insecure-requests`.
- [x] Typecheck, lint, knip, suite completa, build y E2E del área.

## Resultado — 2026-12-31

Comprobado en local con `next start` sobre el build de la rama, sin variables de
Vercel, por HTTP y detrás de un proxy HTTPS:

| Comprobación                     | Antes (`16fbcc5`) | Después                                      |
| -------------------------------- | ----------------- | -------------------------------------------- |
| Cookie de sesión por HTTPS       | sin `Secure`      | con `Secure`                                 |
| `/api/v1/account` y Contacto     | 503 y error       | responden con la cabecera; cerrados sin ella |
| Archivos de Vercel al aceptar    | 4 peticiones      | ninguna                                      |
| `upgrade-insecure-requests` HTTP | presente          | ausente                                      |
| Retorno de OAuth y cierre        | `localhost` y 403 | dominio público y 303                        |
| `no-store` en rutas de acceso    | presente          | presente                                     |

Suite de Vitest: 2410 pruebas pasan y 1 omitida, anterior al cambio. Scripts: 142.
E2E del área: 8 de 8.

[NO VERIFICADO]: producción y previews de Vercel, el acceso con una cuenta real de
Google detrás de un proxy y los envíos a PostHog y Sentry de otra organización.
