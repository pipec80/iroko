import { beforeEach, expect, it, vi } from 'vitest';

const env = vi.hoisted((): Record<string, string | undefined> => ({}));
vi.mock('@/env', () => ({ env }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn() } }));

import { emailEnabled, sendEmail } from '../index';

const absent: undefined = undefined;

beforeEach(() => {
  Object.assign(env, { RESEND_API_KEY: 'key', FROM_EMAIL: 'a@example.test', MAILPIT_URL: absent });
});

it('is on with a sender and a transport', () => {
  expect(emailEnabled()).toBe(true);
});

it.each(['RESEND_API_KEY', 'FROM_EMAIL'])('is off without %s', async (name) => {
  env[name] = absent;
  expect(emailEnabled()).toBe(false);
  await expect(sendEmail('b@example.test', 'Asunto', {} as React.ReactElement)).rejects.toThrow(
    'email_not_configured',
  );
});
