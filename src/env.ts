import { createEnv } from '@t3-oss/env-nextjs';
import { z } from 'zod';
import { appConfig } from '@/config/app.config';
import { DEFAULT_POSTHOG_HOST, posthogHosts } from '@/lib/analytics/posthog-hosts';
import { isMockBillingOptedIn } from '@/lib/billing/mock-policy';
import { missingIntegrationRequirements } from '@/lib/config/integration-requirements';
import { LOCAL_SITE_ORIGIN, isSiteOrigin, parseSiteOrigin } from '@/lib/config/site-origin';
export { isMockBillingAllowed } from '@/lib/billing/mock-policy';

// Vercel sets VERCEL=1 on every build and runtime: a deployment without SITE_URL
// must fail instead of publishing localhost in metadata, robots and emails.
const siteUrlInput = process.env.VERCEL ? z.string() : z.string().default(LOCAL_SITE_ORIGIN);

export const env = createEnv({
  // GitHub Actions passes unset secrets as empty strings.
  // SKIP_ENV_VALIDATION=1 lets CI build without real credentials
  // (used for Dependabot PRs where secrets are unavailable).
  skipValidation: process.env.SKIP_ENV_VALIDATION === '1',

  server: {
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    SITE_URL: siteUrlInput
      .refine(isSiteOrigin, {
        message: 'SITE_URL must be an absolute HTTP(S) origin without path, query or credentials.',
      })
      .transform(parseSiteOrigin),
    HSTS_PRELOAD: z.enum(['true', 'false']).default('false'),
    TRUSTED_CLIENT_IP_HEADER: z
      .string()
      .toLowerCase()
      .regex(/^[a-z0-9-]+$/)
      .refine((header) => !['x-forwarded-for', 'forwarded'].includes(header), {
        message: 'Use a header with a single IP that your proxy always overwrites.',
      })
      .optional(),
    SUPABASE_SECRET_KEY: z.string().min(1),
    IMPERSONATION_COOKIE_SECRET: z.string().regex(/^[0-9a-f]{64}$/i),
    SENTRY_AUTH_TOKEN: z.string().min(1).optional(),
    SENTRY_UPLOAD_SOURCE_MAPS: z.enum(['true', 'false']).optional(),
    LOCAL_VALIDATION: z.enum(['true']).optional(),
    AUTH_EMAIL_OTP_ENABLED: z.enum(['true', 'false']).default('false'),
    AUTH_MAGIC_LINK_ENABLED: z.enum(['true', 'false']).default('false'),
    AUTH_EMAIL_OTP_COOKIE_SECRET: z
      .string()
      .regex(/^[0-9a-f]{64}$/i)
      .optional()
      .refine((secret) => process.env.AUTH_EMAIL_OTP_ENABLED !== 'true' || Boolean(secret), {
        message: 'AUTH_EMAIL_OTP_COOKIE_SECRET is required when Email OTP is enabled.',
      }),
    AUTH_IDENTITY_LINKING_ENABLED: z.enum(['true', 'false']).default('false'),
    AUTH_IDENTITY_LINKING_INTERNAL_URL: z.string().url().optional(),
    AUTH_IDENTITY_LINKING_STATE_SECRET: z
      .string()
      .regex(/^[0-9a-f]{64}$/i)
      .optional(),
    RESEND_API_KEY: z
      .string()
      .min(1)
      .optional()
      .refine(
        (key) =>
          !missingIntegrationRequirements({
            billingEnabled: false,
            provider: 'mock',
            mailTransport: process.env.MAILPIT_URL ? 'mailpit' : 'resend',
            credentials: {
              FROM_EMAIL: process.env.FROM_EMAIL,
              MAILPIT_URL: process.env.MAILPIT_URL,
              RESEND_API_KEY: key,
            },
          }).includes('RESEND_API_KEY'),
        { message: 'RESEND_API_KEY is required for Resend delivery.' },
      ),
    FROM_EMAIL: z.string().email(),
    // Catcher de email local (Mailpit, incluido en el stack de Supabase CLI).
    // Cuando está definida, TODOS los emails de la app van ahí en vez de a
    // Resend — así se pueden ver y testear sin proveedor real ni dominio
    // verificado. Se gatea con esta variable y no con NODE_ENV a propósito:
    // la suite E2E corre `next build && next start`, es decir en modo
    // producción, contra el stack local (mismo motivo documentado en
    // src/proxy.ts para el CSP). Vacía o ausente en producción.
    MAILPIT_URL: z.string().url().optional(),
    BILLING_DEFAULT_PROVIDER: z
      .enum(['mock', 'stripe', 'mercadopago'])
      .default('mock')
      .refine(
        (provider) =>
          !appConfig.features.billing ||
          provider !== 'mock' ||
          isMockBillingOptedIn({
            nodeEnv: process.env.NODE_ENV,
            allowMockBilling: process.env.ALLOW_MOCK_BILLING,
          }),
        {
          message: 'BILLING_DEFAULT_PROVIDER=mock in production requires ALLOW_MOCK_BILLING=true.',
        },
      ),
    ALLOW_MOCK_BILLING: z.enum(['true']).optional(),
    MOCK_BILLING_FIXTURE: z.literal('true').optional(),
    MOCK_BILLING_SECRET: z
      .string()
      .regex(/^[0-9a-f]{64}$/i)
      .optional(),
    STRIPE_SECRET_KEY: z.string().min(1).optional(),
    STRIPE_WEBHOOK_SECRET: z.string().min(1).optional(),
    MERCADOPAGO_ACCESS_TOKEN: z.string().min(1).optional(),
    MERCADOPAGO_WEBHOOK_SECRET: z.string().min(1).optional(),
    BILLING_RECONCILIATION_SECRET: z.string().min(32).optional(),
    WEBHOOK_WORKER_SECRET: z.string().min(32).optional(),
    // Injected automatically by Vercel — never set manually. Absent outside Vercel.
    VERCEL_ENV: z.enum(['production', 'preview', 'development']).optional(),
    VERCEL_GIT_COMMIT_SHA: z.string().optional(),
    // Real ingest host for posthog-node and, at build time, for the `/ingest`
    // rewrites in next.config.ts.
    POSTHOG_HOST: z.string().url().default(DEFAULT_POSTHOG_HOST),
    // Read by next.config.ts at build time; defaults live there.
    SENTRY_ORG: z.string().optional(),
    SENTRY_PROJECT: z.string().optional(),
    SENTRY_UPLOAD_GITHUB_REPOSITORY: z.string().optional(),
    SENTRY_UPLOAD_VERCEL_PROJECT_ID: z.string().optional(),
  },
  client: {
    NEXT_PUBLIC_SUPABASE_URL: z.string().url(),
    NEXT_PUBLIC_AUTH_SAML_ENABLED: z.enum(['true', 'false']).default('false'),
    NEXT_PUBLIC_AUTH_PASSKEYS_ENABLED: z.enum(['true', 'false']).default('false'),
    NEXT_PUBLIC_AUTH_PHONE_MFA_ENABLED: z.enum(['true', 'false']).default('false'),
    NEXT_PUBLIC_PROJECTS_ENABLED: z.enum(['true', 'false']).default('false'),
    NEXT_PUBLIC_ROBOT_ENABLED: z.enum(['true', 'false']).default('false'),
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: z.string().min(1),
    NEXT_PUBLIC_SENTRY_DSN: z.string().url().optional(),
    NEXT_PUBLIC_LOCAL_VALIDATION: z.enum(['true', 'false']).optional(),
    // Cloudflare Turnstile site key. When set, CAPTCHA is shown on auth forms.
    // Pair with [auth.captcha] secret in supabase/config.toml.
    // Local test key (always passes): 1x00000000000000000000AA
    NEXT_PUBLIC_TURNSTILE_SITE_KEY: z.string().optional(),
    // Optional by design (COMMANDMENTS.md): a missing token must never break
    // the app. analytics/client.ts fails loud in dev, stays a no-op in prod.
    NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN: z.string().optional(),
    // Same-origin reverse proxy path (see next.config.ts rewrites) — never
    // the raw PostHog host, so events aren't blocked by tracker blockers.
    NEXT_PUBLIC_POSTHOG_HOST: z.string().default('/ingest'),
    // Derived from POSTHOG_HOST by next.config.ts; never set manually.
    NEXT_PUBLIC_POSTHOG_UI_HOST: z.string().url().default(posthogHosts(DEFAULT_POSTHOG_HOST).ui),
    // Deployment environment outside Vercel. Unset runs count as `local`.
    NEXT_PUBLIC_APP_ENV: z.enum(['production', 'preview']).optional(),
    // O2T-07: `local` runs send no browser analytics unless
    // opted in. Only CI E2E sets it; Playwright intercepts its /ingest traffic.
    NEXT_PUBLIC_ANALYTICS_LOCAL_CAPTURE: z.enum(['true', 'false']).optional(),
  },
  runtimeEnv: {
    NODE_ENV: process.env.NODE_ENV,
    LOG_LEVEL: process.env.LOG_LEVEL ?? 'info',
    SITE_URL: process.env.SITE_URL,
    HSTS_PRELOAD: process.env.HSTS_PRELOAD,
    TRUSTED_CLIENT_IP_HEADER: process.env.TRUSTED_CLIENT_IP_HEADER,
    SUPABASE_SECRET_KEY: process.env.SUPABASE_SECRET_KEY,
    IMPERSONATION_COOKIE_SECRET: process.env.IMPERSONATION_COOKIE_SECRET,
    SENTRY_AUTH_TOKEN: process.env.SENTRY_AUTH_TOKEN,
    SENTRY_UPLOAD_SOURCE_MAPS: process.env.SENTRY_UPLOAD_SOURCE_MAPS,
    LOCAL_VALIDATION: process.env.LOCAL_VALIDATION,
    AUTH_EMAIL_OTP_ENABLED: process.env.AUTH_EMAIL_OTP_ENABLED,
    AUTH_MAGIC_LINK_ENABLED: process.env.AUTH_MAGIC_LINK_ENABLED,
    AUTH_EMAIL_OTP_COOKIE_SECRET: process.env.AUTH_EMAIL_OTP_COOKIE_SECRET,
    AUTH_IDENTITY_LINKING_ENABLED: process.env.AUTH_IDENTITY_LINKING_ENABLED,
    AUTH_IDENTITY_LINKING_INTERNAL_URL: process.env.AUTH_IDENTITY_LINKING_INTERNAL_URL,
    AUTH_IDENTITY_LINKING_STATE_SECRET: process.env.AUTH_IDENTITY_LINKING_STATE_SECRET,
    RESEND_API_KEY: process.env.RESEND_API_KEY,
    FROM_EMAIL: process.env.FROM_EMAIL,
    MAILPIT_URL: process.env.MAILPIT_URL,
    BILLING_DEFAULT_PROVIDER: process.env.BILLING_DEFAULT_PROVIDER ?? 'mock',
    ALLOW_MOCK_BILLING: process.env.ALLOW_MOCK_BILLING,
    MOCK_BILLING_FIXTURE: process.env.MOCK_BILLING_FIXTURE,
    MOCK_BILLING_SECRET: process.env.MOCK_BILLING_SECRET,
    STRIPE_SECRET_KEY: process.env.STRIPE_SECRET_KEY,
    STRIPE_WEBHOOK_SECRET: process.env.STRIPE_WEBHOOK_SECRET,
    MERCADOPAGO_ACCESS_TOKEN: process.env.MERCADOPAGO_ACCESS_TOKEN,
    MERCADOPAGO_WEBHOOK_SECRET: process.env.MERCADOPAGO_WEBHOOK_SECRET,
    BILLING_RECONCILIATION_SECRET: process.env.BILLING_RECONCILIATION_SECRET,
    WEBHOOK_WORKER_SECRET: process.env.WEBHOOK_WORKER_SECRET,
    VERCEL_ENV: process.env.VERCEL_ENV,
    VERCEL_GIT_COMMIT_SHA: process.env.VERCEL_GIT_COMMIT_SHA,
    POSTHOG_HOST: process.env.POSTHOG_HOST ?? DEFAULT_POSTHOG_HOST,
    SENTRY_ORG: process.env.SENTRY_ORG,
    SENTRY_PROJECT: process.env.SENTRY_PROJECT,
    SENTRY_UPLOAD_GITHUB_REPOSITORY: process.env.SENTRY_UPLOAD_GITHUB_REPOSITORY,
    SENTRY_UPLOAD_VERCEL_PROJECT_ID: process.env.SENTRY_UPLOAD_VERCEL_PROJECT_ID,
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_AUTH_SAML_ENABLED: process.env.NEXT_PUBLIC_AUTH_SAML_ENABLED,
    NEXT_PUBLIC_AUTH_PASSKEYS_ENABLED: process.env.NEXT_PUBLIC_AUTH_PASSKEYS_ENABLED,
    NEXT_PUBLIC_AUTH_PHONE_MFA_ENABLED: process.env.NEXT_PUBLIC_AUTH_PHONE_MFA_ENABLED,
    NEXT_PUBLIC_PROJECTS_ENABLED: process.env.NEXT_PUBLIC_PROJECTS_ENABLED,
    NEXT_PUBLIC_ROBOT_ENABLED: process.env.NEXT_PUBLIC_ROBOT_ENABLED,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    NEXT_PUBLIC_SENTRY_DSN: process.env.NEXT_PUBLIC_SENTRY_DSN,
    NEXT_PUBLIC_LOCAL_VALIDATION: process.env.NEXT_PUBLIC_LOCAL_VALIDATION,
    NEXT_PUBLIC_TURNSTILE_SITE_KEY: process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY,
    NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN: process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN,
    NEXT_PUBLIC_POSTHOG_HOST: process.env.NEXT_PUBLIC_POSTHOG_HOST ?? '/ingest',
    NEXT_PUBLIC_POSTHOG_UI_HOST: process.env.NEXT_PUBLIC_POSTHOG_UI_HOST,
    NEXT_PUBLIC_APP_ENV: process.env.NEXT_PUBLIC_APP_ENV,
    NEXT_PUBLIC_ANALYTICS_LOCAL_CAPTURE: process.env.NEXT_PUBLIC_ANALYTICS_LOCAL_CAPTURE,
  },
});
