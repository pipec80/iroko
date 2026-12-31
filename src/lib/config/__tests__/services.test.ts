import { describe, expect, it } from 'vitest';

import { assertServices, inspectServices, isEmailConfigured, type Variables } from '../services';

const required: Variables = {
  NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321',
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'publishable-value',
  SUPABASE_SECRET_KEY: 'secret-value',
  IMPERSONATION_COOKIE_SECRET: 'cookie-value',
  SITE_URL: 'https://www.example.test',
  NODE_ENV: 'production',
};
const resend: Variables = { RESEND_API_KEY: 'resend-value', FROM_EMAIL: 'app@example.test' };
const mercadopago: Variables = {
  BILLING_DEFAULT_PROVIDER: 'mercadopago',
  MERCADOPAGO_ACCESS_TOKEN: 'token-value',
  MERCADOPAGO_WEBHOOK_SECRET: 'webhook-value',
};

function report(id: string, variables: Variables) {
  const found = inspectServices({ ...required, ...variables }).find((service) => service.id === id);
  if (!found) throw new Error(`unknown_service:${id}`);
  return found;
}
const missing = (id: string, variables: Variables) =>
  report(id, variables).problems.map(({ variable }) => variable);

describe('an installation with only the required variables', () => {
  it('starts in production with every optional service off', () => {
    expect(() => assertServices(required, { includeRequired: true })).not.toThrow();
    const optional = inspectServices(required).filter((service) => !service.required);
    expect(optional.filter(({ state }) => state === 'active' || state === 'incomplete')).toEqual(
      [],
    );
  });

  it('treats blank lines as absent', () => {
    const blank = Object.fromEntries(
      [
        'RESEND_API_KEY',
        'FROM_EMAIL',
        'MAILPIT_URL',
        'STRIPE_SECRET_KEY',
        'MERCADOPAGO_ACCESS_TOKEN',
        'BILLING_DEFAULT_PROVIDER',
      ].map((name) => [name, '']),
    );
    expect(() => assertServices({ ...required, ...blank })).not.toThrow();
  });
});

describe('a half configured service stops startup and names what is missing', () => {
  it.each<[string, string, Variables, string]>([
    ['Resend without a sender', 'email', { RESEND_API_KEY: 'k' }, 'FROM_EMAIL'],
    ['a sender without a mail service', 'email', { FROM_EMAIL: 'a@b.test' }, 'RESEND_API_KEY'],
    [
      'Mailpit without a sender',
      'email',
      { MAILPIT_URL: 'http://127.0.0.1:54324', SITE_URL: 'http://localhost:3000' },
      'FROM_EMAIL',
    ],
    [
      'Mercado Pago without its token',
      'billing',
      { ...mercadopago, MERCADOPAGO_ACCESS_TOKEN: '' },
      'MERCADOPAGO_ACCESS_TOKEN',
    ],
    [
      'Mercado Pago without its webhook secret',
      'billing',
      { ...mercadopago, MERCADOPAGO_WEBHOOK_SECRET: '' },
      'MERCADOPAGO_WEBHOOK_SECRET',
    ],
    [
      'Stripe without its webhook secret',
      'billing',
      { BILLING_DEFAULT_PROVIDER: 'stripe', STRIPE_SECRET_KEY: 'k' },
      'STRIPE_WEBHOOK_SECRET',
    ],
    [
      'Stripe without its API key',
      'billing',
      { BILLING_DEFAULT_PROVIDER: 'stripe', STRIPE_WEBHOOK_SECRET: 'k' },
      'STRIPE_SECRET_KEY',
    ],
    [
      'the mock provider without its secret',
      'billing',
      { BILLING_DEFAULT_PROVIDER: 'mock', ALLOW_MOCK_BILLING: 'true' },
      'MOCK_BILLING_SECRET',
    ],
    [
      'the mock provider in production without permission',
      'billing',
      { BILLING_DEFAULT_PROVIDER: 'mock', MOCK_BILLING_SECRET: 'k' },
      'ALLOW_MOCK_BILLING',
    ],
    [
      'payment keys without a chosen provider',
      'billing',
      { ...mercadopago, BILLING_DEFAULT_PROVIDER: '' },
      'BILLING_DEFAULT_PROVIDER',
    ],
    [
      'an unknown provider',
      'billing',
      { BILLING_DEFAULT_PROVIDER: 'other' },
      'BILLING_DEFAULT_PROVIDER',
    ],
    [
      'half a pair of a provider that is not the chosen one',
      'billing',
      { ...mercadopago, STRIPE_SECRET_KEY: 'k' },
      'STRIPE_WEBHOOK_SECRET',
    ],
    [
      'email codes without their cookie secret',
      'email-otp',
      { AUTH_EMAIL_OTP_ENABLED: 'true' },
      'AUTH_EMAIL_OTP_COOKIE_SECRET',
    ],
    [
      'identity linking without its internal URL',
      'identity-linking',
      { AUTH_IDENTITY_LINKING_ENABLED: 'true', AUTH_IDENTITY_LINKING_STATE_SECRET: 'k' },
      'AUTH_IDENTITY_LINKING_INTERNAL_URL',
    ],
    [
      'identity linking without its secret',
      'identity-linking',
      { AUTH_IDENTITY_LINKING_ENABLED: 'true', AUTH_IDENTITY_LINKING_INTERNAL_URL: 'https://a.b' },
      'AUTH_IDENTITY_LINKING_STATE_SECRET',
    ],
  ])('%s', (_case, id, variables, variable) => {
    expect(report(id, variables).state).toBe('incomplete');
    expect(missing(id, variables)).toEqual([variable]);
    expect(() => assertServices({ ...required, ...variables })).toThrow(variable);
  });

  it.each([
    'NEXT_PUBLIC_SUPABASE_URL',
    'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY',
    'SUPABASE_SECRET_KEY',
    'IMPERSONATION_COOKIE_SECRET',
  ])('an installation without %s', (name) => {
    const variables = { ...required, [name]: '' };
    expect(() => assertServices(variables, { includeRequired: true })).toThrow(name);
    // `next typegen` loads next.config.ts without any variable.
    expect(() => assertServices(variables)).not.toThrow();
  });

  it('a Vercel deployment without SITE_URL', () => {
    const variables = { ...required, SITE_URL: '', VERCEL: '1' };
    expect(() => assertServices(variables, { includeRequired: true })).toThrow('SITE_URL');
  });
});

describe('Mailpit', () => {
  const mailpit: Variables = {
    MAILPIT_URL: 'http://127.0.0.1:54324',
    FROM_EMAIL: 'app@example.test',
  };

  it('is accepted locally, also in production mode as the E2E suite runs', () => {
    for (const SITE_URL of ['http://localhost:3000', 'http://127.0.0.1:3000', '']) {
      expect(report('email', { ...mailpit, SITE_URL }).state).toBe('active');
    }
  });

  it.each<[string, Variables]>([
    ['a public address', { SITE_URL: 'https://www.example.test' }],
    ['a Vercel production', { SITE_URL: 'http://localhost:3000', VERCEL_ENV: 'production' }],
    ['a Vercel preview', { SITE_URL: 'http://localhost:3000', VERCEL_ENV: 'preview' }],
  ])('is rejected on %s, even next to Resend', (_case, where) => {
    expect(missing('email', { ...resend, ...mailpit, ...where })).toEqual(['MAILPIT_URL']);
  });
});

describe('services that never stop startup', () => {
  it.each<[string, string, Variables, string]>([
    [
      'Google without its secret',
      'google',
      { GOOGLE_CLIENT_ID: 'k' },
      'SUPABASE_AUTH_EXTERNAL_GOOGLE_SECRET',
    ],
    [
      'Google without its client',
      'google',
      { SUPABASE_AUTH_EXTERNAL_GOOGLE_SECRET: 'k' },
      'GOOGLE_CLIENT_ID',
    ],
    [
      'source maps without a token',
      'sentry-source-maps',
      { SENTRY_UPLOAD_SOURCE_MAPS: 'true' },
      'SENTRY_AUTH_TOKEN',
    ],
  ])('%s is only reported', (_case, id, variables, variable) => {
    expect(report(id, variables).state).toBe('incomplete');
    expect(missing(id, variables)).toEqual([variable]);
    expect(() => assertServices({ ...required, ...variables })).not.toThrow();
  });

  it('leaves the captcha and the Supabase Auth mail server to a manual check', () => {
    for (const id of ['captcha', 'auth-smtp']) {
      expect(report(id, { NEXT_PUBLIC_TURNSTILE_SITE_KEY: 'k' })).toMatchObject({
        state: 'manual',
        note: expect.stringContaining('Supabase'),
      });
    }
  });
});

it('reports complete services as active', () => {
  expect(report('email', resend).state).toBe('active');
  expect(report('billing', mercadopago).state).toBe('active');
  expect(report('sentry', { NEXT_PUBLIC_SENTRY_DSN: 'k' }).state).toBe('active');
  expect(report('posthog', { NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN: 'k' }).state).toBe('active');
});

it('never reports Stripe as ready, because its adapter is unfinished', () => {
  const stripe = {
    BILLING_DEFAULT_PROVIDER: 'stripe',
    STRIPE_SECRET_KEY: 'k',
    STRIPE_WEBHOOK_SECRET: 'k',
  };
  expect(report('billing', stripe).state).toBe('unfinished');
  expect(() => assertServices({ ...required, ...stripe })).not.toThrow();
});

it('lists every problem with its purpose and source, and never a value', () => {
  const variables = {
    ...required,
    RESEND_API_KEY: 'do-not-print-1',
    BILLING_DEFAULT_PROVIDER: 'do-not-print-2',
    MERCADOPAGO_ACCESS_TOKEN: 'do-not-print-3',
  };
  let message = '';
  try {
    assertServices(variables);
  } catch (error) {
    message = String(error);
  }
  expect(message).toContain('FROM_EMAIL');
  expect(message).toContain('BILLING_DEFAULT_PROVIDER');
  expect(message).toContain('Para qué sirve:');
  expect(message).toContain('Dónde conseguirla:');
  expect(message).not.toContain('do-not-print');
  for (const { problems } of inspectServices(variables)) {
    for (const problem of problems) {
      expect(problem.purpose).not.toBe('');
      expect(problem.source).not.toBe('');
    }
  }
});

it('skips the check only when validation is skipped', () => {
  const broken = { ...required, RESEND_API_KEY: 'k' };
  expect(() => assertServices({ ...broken, SKIP_ENV_VALIDATION: '1' })).not.toThrow();
  expect(() => assertServices({ ...broken, SKIP_ENV_VALIDATION: '0' })).toThrow();
});

it('knows whether the app can send email', () => {
  expect(isEmailConfigured(resend)).toBe(true);
  expect(isEmailConfigured({ ...resend, RESEND_API_KEY: '' })).toBe(false);
  expect(isEmailConfigured({ ...resend, FROM_EMAIL: '' })).toBe(false);
});
