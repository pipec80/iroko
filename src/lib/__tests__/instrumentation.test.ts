// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const info = vi.hoisted(() => vi.fn());
vi.mock('@sentry/nextjs', () => ({ captureRequestError: vi.fn() }));
vi.mock('../../../sentry.server.config', () => ({}));
vi.mock('@/lib/logger', () => ({ logger: { info } }));
vi.mock('@/env', () => ({ env: {} }));

import { register } from '../../instrumentation';

const absent: undefined = undefined;

beforeEach(() => {
  vi.stubEnv('NEXT_RUNTIME', 'nodejs');
  for (const name of [
    'SKIP_ENV_VALIDATION',
    'RESEND_API_KEY',
    'FROM_EMAIL',
    'MAILPIT_URL',
    'BILLING_DEFAULT_PROVIDER',
  ])
    vi.stubEnv(name, absent);
  vi.stubEnv('IMPERSONATION_COOKIE_SECRET', 'ab'.repeat(32));
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it('logs the services that are off', async () => {
  await register();
  expect(info).toHaveBeenCalledWith(
    expect.objectContaining({
      action: 'startup.services',
      off: expect.arrayContaining(['email', 'billing']),
    }),
    expect.any(String),
  );
});

it.each([
  ['a half configured service', 'RESEND_API_KEY', 'synthetic', 'FROM_EMAIL'],
  ['a missing required variable', 'IMPERSONATION_COOKIE_SECRET', '', 'IMPERSONATION_COOKIE_SECRET'],
])('explains %s and ends the process', async (_case, name, value, expected) => {
  vi.stubEnv(name, value);
  const written: string[] = [];
  vi.spyOn(process.stderr, 'write').mockImplementation(((text: string, done?: () => void) => {
    written.push(text);
    done?.();
    return true;
  }) as typeof process.stderr.write);
  const exit = vi.spyOn(process, 'exit').mockImplementation(() => {
    throw new Error('process ended');
  });
  await expect(register()).rejects.toThrow('process ended');
  expect(exit).toHaveBeenCalledWith(1);
  expect(written.join('')).toContain(expected);
});
