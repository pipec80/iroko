import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const sentry = vi.hoisted(() => ({ withSentryConfig: vi.fn((config: unknown) => config) }));
vi.mock('@sentry/nextjs/config', () => sentry);
vi.mock('@next/bundle-analyzer', () => ({ default: () => (config: unknown) => config }));
vi.mock('next-intl/plugin', () => ({ default: () => (config: unknown) => config }));

const absentEnvironmentValue: undefined = undefined;

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  for (const name of [
    'LOCAL_VALIDATION',
    'NEXT_PUBLIC_LOCAL_VALIDATION',
    'POSTHOG_HOST',
    'SENTRY_ORG',
    'SENTRY_PROJECT',
    'SENTRY_UPLOAD_SOURCE_MAPS',
    'SENTRY_UPLOAD_GITHUB_REPOSITORY',
    'SENTRY_UPLOAD_VERCEL_PROJECT_ID',
    'BILLING_DEFAULT_PROVIDER',
    'RESEND_API_KEY',
    'FROM_EMAIL',
    'MAILPIT_URL',
  ])
    vi.stubEnv(name, absentEnvironmentValue);
});
afterEach(() => vi.unstubAllEnvs());

async function loadConfig() {
  const { default: config } = await import('../../../next.config');
  return { config, rewrites: await config.rewrites?.() };
}

it('keeps the current PostHog and Sentry destinations by default', async () => {
  const { config, rewrites } = await loadConfig();
  expect(rewrites).toEqual([
    {
      source: '/ingest/static/:path*',
      destination: 'https://us-assets.i.posthog.com/static/:path*',
    },
    { source: '/ingest/:path*', destination: 'https://us.i.posthog.com/:path*' },
  ]);
  expect(config.env?.NEXT_PUBLIC_POSTHOG_UI_HOST).toBe('https://us.posthog.com');
  expect(sentry.withSentryConfig).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ org: 'iroko', project: 'iroko' }),
  );
});

it('sends the browser proxy to the configured PostHog region', async () => {
  vi.stubEnv('POSTHOG_HOST', 'https://eu.i.posthog.com');
  const { config, rewrites } = await loadConfig();
  expect(rewrites).toEqual([
    {
      source: '/ingest/static/:path*',
      destination: 'https://eu-assets.i.posthog.com/static/:path*',
    },
    { source: '/ingest/:path*', destination: 'https://eu.i.posthog.com/:path*' },
  ]);
  expect(config.env?.NEXT_PUBLIC_POSTHOG_UI_HOST).toBe('https://eu.posthog.com');
});

it('uploads source maps to the configured Sentry project from its own repository', async () => {
  vi.stubEnv('SENTRY_ORG', 'buyer-org');
  vi.stubEnv('SENTRY_PROJECT', 'buyer-app');
  vi.stubEnv('SENTRY_UPLOAD_GITHUB_REPOSITORY', 'buyer/app');
  vi.stubEnv('SENTRY_UPLOAD_SOURCE_MAPS', 'true');
  vi.stubEnv('SENTRY_AUTH_TOKEN', 'test-upload-token');
  vi.stubEnv('CI', 'true');
  vi.stubEnv('GITHUB_REPOSITORY', 'buyer/app');
  vi.stubEnv('GITHUB_REF', 'refs/heads/main');
  vi.stubEnv('GITHUB_EVENT_NAME', 'push');
  await loadConfig();
  expect(sentry.withSentryConfig).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({
      org: 'buyer-org',
      project: 'buyer-app',
      authToken: 'test-upload-token',
    }),
  );
});

it('treats blank lines as absent', async () => {
  vi.stubEnv('POSTHOG_HOST', '');
  vi.stubEnv('SENTRY_UPLOAD_SOURCE_MAPS', '');
  const { config } = await loadConfig();
  expect(config.env?.NEXT_PUBLIC_POSTHOG_UI_HOST).toBe('https://us.posthog.com');
});

it('tells the browser whether a payment provider was chosen', async () => {
  expect((await loadConfig()).config.env?.NEXT_PUBLIC_BILLING_ENABLED).toBe('false');
  vi.resetModules();
  vi.stubEnv('BILLING_DEFAULT_PROVIDER', 'mercadopago');
  vi.stubEnv('MERCADOPAGO_ACCESS_TOKEN', 'synthetic');
  vi.stubEnv('MERCADOPAGO_WEBHOOK_SECRET', 'synthetic');
  expect((await loadConfig()).config.env?.NEXT_PUBLIC_BILLING_ENABLED).toBe('true');
});

it('stops the build when a service is half configured', async () => {
  vi.stubEnv('RESEND_API_KEY', 'synthetic');
  await expect(loadConfig()).rejects.toThrow('FROM_EMAIL');
});
