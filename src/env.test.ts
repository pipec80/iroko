// @vitest-environment node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { inspectServices } from './lib/config/services';

const absent: undefined = undefined;
const required = {
  NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321',
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'synthetic-publishable',
  SUPABASE_SECRET_KEY: 'synthetic-secret',
  IMPERSONATION_COOKIE_SECRET: 'ab'.repeat(32),
  SITE_URL: 'http://localhost:3000',
};
const template = readFileSync(resolve('.env.example'), 'utf8');

/** Names in the template, including the ones it leaves commented out. */
const documentedNames = [...template.matchAll(/^#? ?([A-Z][A-Z0-9_]+)=/gm)].map(
  ([, name]) => name ?? '',
);
const templateValues = Object.fromEntries(
  [...template.matchAll(/^([A-Z][A-Z0-9_]+)=(.*)$/gm)].map(([, name, value]) => [
    name ?? '',
    (value ?? '').trim(),
  ]),
);

async function loadEnv(variables: Record<string, string>, nodeEnv: string) {
  for (const [name, value] of Object.entries(variables)) vi.stubEnv(name, value);
  vi.stubEnv('NODE_ENV', nodeEnv);
  const { env } = await import('./env');
  return env;
}

beforeEach(() => {
  vi.resetModules();
  for (const name of [
    ...documentedNames,
    'SKIP_ENV_VALIDATION',
    'VERCEL',
    'LOG_LEVEL',
    'MOCK_BILLING_FIXTURE',
  ])
    vi.stubEnv(name, absent);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('environment validation', () => {
  it.each(['development', 'production'])(
    'starts in %s with only the required variables',
    async (nodeEnv) => {
      const env = await loadEnv(required, nodeEnv);
      expect(env.RESEND_API_KEY).toBeUndefined();
      expect(env.FROM_EMAIL).toBeUndefined();
      expect(env.BILLING_DEFAULT_PROVIDER).toBeUndefined();
    },
  );

  it.each(['development', 'production'])(
    'starts in %s from the template once its required variables are filled',
    async (nodeEnv) => {
      await expect(loadEnv({ ...templateValues, ...required }, nodeEnv)).resolves.toBeDefined();
    },
  );

  it('treats blank lines as absent and applies the defaults', async () => {
    const env = await loadEnv(
      {
        ...required,
        SITE_URL: '',
        LOG_LEVEL: '',
        POSTHOG_HOST: '',
        NEXT_PUBLIC_POSTHOG_HOST: '',
        STRIPE_SECRET_KEY: '',
        ALLOW_MOCK_BILLING: '',
        BILLING_RECONCILIATION_SECRET: '',
      },
      'production',
    );
    expect(env.SITE_URL).toBe('http://localhost:3000');
    expect(env.LOG_LEVEL).toBe('info');
    expect(env.POSTHOG_HOST).toBe('https://us.i.posthog.com');
    expect(env.NEXT_PUBLIC_POSTHOG_HOST).toBe('/ingest');
    expect(env.STRIPE_SECRET_KEY).toBeUndefined();
  });

  it('names the invalid variables without showing their values', async () => {
    const failure = await loadEnv(
      { ...required, IMPERSONATION_COOKIE_SECRET: 'do-not-print', FROM_EMAIL: 'do-not-print' },
      'production',
    ).catch((error: unknown) => String(error));
    expect(failure).toContain('Invalid environment variables');
    expect(failure).toContain('IMPERSONATION_COOKIE_SECRET');
    expect(failure).toContain('FROM_EMAIL');
    expect(failure).toContain('pnpm setup:check');
    expect(failure).not.toContain('do-not-print');
  });
});

describe('.env.example', () => {
  it('leaves uncommented only what the app needs to start', () => {
    expect(Object.keys(templateValues).sort()).toEqual(Object.keys(required).sort());
    const incomplete = inspectServices(templateValues).filter(
      ({ state }) => state === 'incomplete',
    );
    expect(incomplete.every((service) => service.required)).toBe(true);
  });

  it('documents every variable that the app reads', () => {
    const source = readFileSync(resolve('src/env.ts'), 'utf8');
    const read = [...source.matchAll(/^ {4}([A-Z][A-Z0-9_]+): process\.env/gm)].map(
      ([, name]) => name ?? '',
    );
    const automatic = [
      'NODE_ENV',
      'VERCEL_ENV',
      'VERCEL_GIT_COMMIT_SHA',
      'LOCAL_VALIDATION',
      'NEXT_PUBLIC_LOCAL_VALIDATION',
      'NEXT_PUBLIC_POSTHOG_UI_HOST',
      'NEXT_PUBLIC_BILLING_ENABLED',
    ];
    expect(read.length).toBeGreaterThan(40);
    expect(
      read.filter((name) => !automatic.includes(name) && !documentedNames.includes(name)),
    ).toEqual([]);
  });
});
