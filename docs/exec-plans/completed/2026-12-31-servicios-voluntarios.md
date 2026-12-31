# Servicios voluntarios y avisos de configuración (IRO-55)

**Objetivo:** sin clave, el servicio está apagado y la app funciona igual. A medias, el arranque se
detiene y dice qué falta, para qué sirve y dónde conseguirlo, sin mostrar valores.

**Arquitectura:** una sola tabla de servicios, `src/lib/config/services.ts`, sin alias ni
dependencias. La usan `next.config.ts` (desarrollo, compilación y arranque), `src/instrumentation.ts`
(arranque) y `pnpm setup:check`. `src/env.ts` valida solo la forma de cada variable.

**Fuente:** IRO-55 en Linear y `t3-env`, «Treat empty strings as undefined»
(<https://env.t3.gg/docs/customization>).

## Vigencia

Con las reglas de `src/env.ts` y sin leer `.env.local`:

| Caso                                | Resultado  | Variables que lo detienen                                                                         |
| ----------------------------------- | ---------- | ------------------------------------------------------------------------------------------------- |
| Plantilla con lo básico, desarrollo | No arranca | `ALLOW_MOCK_BILLING`, las dos de Stripe, las dos de Mercado Pago, `BILLING_RECONCILIATION_SECRET` |
| Plantilla con lo básico, producción | No arranca | Las mismas y `BILLING_DEFAULT_PROVIDER`                                                           |
| Solo lo básico, producción          | No arranca | `RESEND_API_KEY`, `FROM_EMAIL`, `BILLING_DEFAULT_PROVIDER`                                        |

Después del cambio, los tres casos arrancan.

## Decisiones

- **Básico:** las tres variables de Supabase e `IMPERSONATION_COOKIE_SECRET`. `SITE_URL` conserva su
  regla actual: obligatoria en Vercel, `localhost` por defecto fuera.
- **Pagos:** la pasarela es la que nombra `BILLING_DEFAULT_PROVIDER`; sin ella, el módulo está
  apagado. Claves de Stripe o Mercado Pago sin pasarela elegida cuentan como configuración a medias.
- **Pasarela simulada:** en producción sigue exigiendo `ALLOW_MOCK_BILLING=true`, y
  `isMockBillingAllowed` no cambia.
- **Interruptor en el navegador:** `next.config.ts` deriva `NEXT_PUBLIC_BILLING_ENABLED` al compilar,
  como ya hace con `NEXT_PUBLIC_POSTHOG_UI_HOST`. Nadie la escribe a mano.
- **Cobros anteriores:** los webhooks y la revisión de cobros siguen usando las claves presentes,
  aunque el módulo esté apagado.
- **Correo apagado:** no se crean invitaciones, porque su enlace existe una sola vez y se perdería.
- **`MAILPIT_URL`:** se rechaza si `SITE_URL` no es local o si `VERCEL_ENV` es `production` o
  `preview`. La suite E2E usa `http://localhost:3000` y sigue igual.
- **Fuera de alcance:** botón de Google (IRO-21), correo de soporte (IRO-22), panel (IRO-56), SMTP
  propio (IRO-57) y Stripe (IRO-58; `setup:check` lo muestra «en desarrollo», nunca «activo»).

## Tareas

### 1. Tabla de servicios y arranque

Archivos: crear `src/lib/config/services.ts` y su prueba; modificar `src/env.ts`, `src/env.test.ts`,
`next.config.ts`, `src/instrumentation.ts`, `src/lib/billing/registry.ts`; retirar
`src/lib/config/integration-requirements.ts` y su prueba.

```ts
export type ServiceState = 'active' | 'off' | 'incomplete';
export type ServiceProblem = { variable: string; reason: string; purpose: string; source: string };
export type ServiceReport = {
  id: string;
  name: string;
  required: boolean;
  stopsStartup: boolean;
  state: ServiceState;
  problems: ServiceProblem[];
  /** What this app cannot see and the owner must check by hand. */
  manualCheck?: string;
};
export type Variables = Record<string, string | undefined>;
export const providerCredentialKeys; // se muda aquí
export function inspectServices(variables: Variables): ServiceReport[];
export function isEmailConfigured(variables: Variables): boolean;
/** Throws one message with every problem; names only, never values. */
export function assertServices(variables: Variables, options?: { includeRequired?: boolean }): void;
```

Reglas (vacío o solo espacios cuenta como ausente):

| Servicio                               | Apagado si falta                   | A medias si                                                                                             | Detiene |
| -------------------------------------- | ---------------------------------- | ------------------------------------------------------------------------------------------------------- | ------- |
| Supabase (básico)                      | nunca                              | falta alguna de sus tres variables                                                                      | sí      |
| Sesión interna (básico)                | nunca                              | falta `IMPERSONATION_COOKIE_SECRET`                                                                     | sí      |
| Correo de la app                       | las tres                           | falta `FROM_EMAIL`; hay `FROM_EMAIL` sin transporte; `MAILPIT_URL` publicada                            | sí      |
| Pagos                                  | pasarela y claves reales           | falta una clave de la elegida; un par incompleto; claves sin pasarela; `mock` en producción sin permiso | sí      |
| Entrar con código                      | `AUTH_EMAIL_OTP_ENABLED`≠`true`    | falta `AUTH_EMAIL_OTP_COOKIE_SECRET`                                                                    | sí      |
| Vincular Google a mano                 | su interruptor≠`true`              | falta su URL interna o su secreto                                                                       | sí      |
| Entrar con Google                      | las dos                            | hay una sola                                                                                            | no      |
| Mapas de Sentry                        | `SENTRY_UPLOAD_SOURCE_MAPS`≠`true` | falta `SENTRY_AUTH_TOKEN`                                                                               | no      |
| Sentry, PostHog                        | su clave                           | —                                                                                                       | no      |
| Captcha, SMTP de Auth                  | —                                  | siempre «revisar a mano»                                                                                | no      |
| Webhooks salientes, revisión de cobros | su secreto                         | — (la otra mitad vive en Vault: «revisar a mano»)                                                       | no      |

- [x] Pruebas que fallan: una por cada fila «a medias», apagado total, valores nunca en el mensaje.
- [x] `env.test.ts` con el `createEnv` real: solo lo básico arranca en producción; líneas vacías
      cuentan como ausentes; `.env.example` con lo básico arranca en desarrollo y producción.
- [x] `emptyStringAsUndefined: true`; `RESEND_API_KEY`, `FROM_EMAIL` y `BILLING_DEFAULT_PROVIDER`
      opcionales; sin reglas cruzadas en `env.ts`.
- [x] Vacío como ausente también en lecturas directas: `POSTHOG_HOST` y `SENTRY_UPLOAD_SOURCE_MAPS`
      en `next.config.ts`, y `src/lib/deployment-environment.ts`.
- [x] `next.config.ts` llama a `assertServices(process.env)`; `register()` llama a
      `assertServices(process.env, { includeRequired: true })`, importa `@/env` y registra los
      servicios apagados. `SKIP_ENV_VALIDATION=1` omite ambas.

### 2. Correo apagado

Archivos: `src/lib/email/index.tsx`, `src/lib/auth/welcome-email.ts`, `src/lib/notifications/index.ts`,
`src/app/[locale]/dashboard/team/actions.ts`, `src/components/dashboard/team/invite-form.tsx`,
`src/app/[locale]/(public)/contact/{page,actions}.tsx`, `messages/*.json` y sus pruebas.

- [x] `emailEnabled(): boolean` en `src/lib/email`. Bienvenida y notificación no intentan enviar ni
      registran un error.
- [x] `inviteMembers` responde `email_unavailable` antes de llamar a `invite_members`; texto en es,
      en, pt y fr.
- [x] Contacto muestra sus datos sin el formulario, y la acción responde `send_failed` sin gastar
      el límite de envíos.

### 3. Pagos apagados

Archivos: `src/config/app.config.ts`, `next.config.ts`, `src/lib/billing/{registry,public-catalog}.ts`,
los enlaces a `/dashboard/billing` y `/pricing`, `src/app/sitemap.ts` y sus pruebas.

- [x] `features.billing` es falso cuando `NEXT_PUBLIC_BILLING_ENABLED === 'false'`.
- [x] Sin pagos no aparecen la sección de planes de la portada, `/pricing` (404), sus enlaces y su
      entrada en el sitemap, ni los botones «Ver planes» del dashboard.
- [x] El catálogo no registra una advertencia cuando los pagos están apagados a propósito.

### 4. Cola de correos y Google en Supabase

Archivos: `supabase/functions/process-email-queue/handler.ts`, su prueba y `supabase/config.toml`.

- [x] Sin `RESEND_API_KEY` ni `FROM_EMAIL`: 200 `{"disabled":true}` sin abrir la cola; los mensajes
      quedan guardados. Con una sola de las dos: 500, como hoy.
- [x] `[auth.external.google] enabled = false` y `enabled = true` en
      `[remotes.iroko.auth.external.google]`.

### 5. `pnpm setup:check`

Archivos: `scripts/setup-check.mjs`, su prueba, `package.json`.

- [x] Lee `.env.development.local`, `.env.local`, `.env.development` y `.env` con el orden de Next.js, usa
      `inspectServices` y muestra activo, apagado, incompleto o revisar a mano. Nunca muestra
      valores. Sale con 1 si algo está incompleto.

### 6. Plantilla, CI y documentación

Archivos: `.env.example`, `.github/workflows/ci.yml`, `docs/architecture/external-services.md`,
`docs/index.md`, `docs/runbooks/{independent-installation,email-queue}.md`.

- [x] `.env.example` en tres bloques: solo Next.js, solo Supabase, en ambos lados. Lo básico primero;
      lo voluntario, comentado. Suma `WEBHOOK_WORKER_SECRET` y `SUPABASE_AUTH_CAPTCHA_SECRET`.
      Corrige los comentarios de Google y `MAILPIT_URL`.
- [x] Los trabajos E2E de CI declaran `BILLING_DEFAULT_PROVIDER: mock`, que antes era implícito.
- [x] La regla para sumar servicios queda en `docs/architecture/external-services.md`.

## Aceptación

- [x] Con solo lo básico, la app compila y arranca en modo producción; portada, acceso y Contacto
      responden 200 y `/es/pricing`, 404.
- [x] Un servicio a medias detiene la compilación y el arranque con un mensaje claro.
- [x] `pnpm typecheck`, `pnpm lint`, `pnpm knip`, suite completa, scripts, Deno y E2E del área.

## Diferencias con el plan

- Google con sus dos claves sale como «revisar a mano»: la app no puede saber si Supabase lo tiene
  encendido.
- `setup:check` también ejecuta `src/env.ts`, para avisar de valores mal escritos sin repetir reglas.
- La bienvenida se da por hecha aunque el correo esté apagado: al encenderlo después, no se saluda a
  cuentas antiguas.
- Next.js solo registra un fallo de `register()` y deja vivo el proceso. `src/instrumentation.ts`
  escribe el aviso y lo termina con salida 1.
