import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const cookies = new Map<string, string>();
  return {
    enabled: 'true',
    cookies,
    set: vi.fn((name: string, value: string) => cookies.set(name, value)),
  };
});

vi.mock('next/headers', () => ({
  cookies: async () => ({
    set: mocks.set,
    get: (name: string) => ({ value: mocks.cookies.get(name) }),
    delete: (name: string) => mocks.cookies.delete(name),
  }),
}));
vi.mock('@/env', () => ({
  env: {
    SITE_URL: 'https://app.example.test',
    get AUTH_EMAIL_OTP_ENABLED() {
      return mocks.enabled;
    },
    AUTH_EMAIL_OTP_COOKIE_SECRET: 'a'.repeat(64),
  },
}));

import {
  clearEmailOtpContext,
  readEmailOtpContext,
  writeEmailOtpContext,
} from './email-otp-context';

const payload = { email: 'ana@example.test', locale: 'es', next: '/es/dashboard' };

describe('email code request context', () => {
  beforeEach(() => {
    mocks.enabled = 'true';
    mocks.cookies.clear();
    mocks.set.mockClear();
    vi.useFakeTimers();
  });
  afterEach(() => vi.useRealTimers());

  it('stores an HTTPS-only HttpOnly cookie and clears it after verification', async () => {
    await writeEmailOtpContext('signup', payload);
    expect(mocks.set).toHaveBeenCalledWith(
      'iroko-email-otp-signup',
      expect.any(String),
      expect.objectContaining({ secure: true, httpOnly: true, sameSite: 'lax' }),
    );
    expect(await readEmailOtpContext('signup')).toEqual(payload);
    await clearEmailOtpContext('signup');
    expect(await readEmailOtpContext('signup')).toBeNull();
  });

  it('rejects a tampered body and a request cookie copied to the other surface', async () => {
    await writeEmailOtpContext('signup', payload);
    const name = 'iroko-email-otp-signup';
    const signed = mocks.cookies.get(name);
    if (!signed) throw new Error('Signup context missing');
    mocks.cookies.set('iroko-email-otp-login', signed);
    expect(await readEmailOtpContext('login')).toBeNull();

    const signature = signed.split('.')[1];
    const changed = Buffer.from(
      JSON.stringify({ ...payload, next: '/es/dashboard/account' }),
    ).toString('base64url');
    mocks.cookies.set(name, `${changed}.${signature}`);
    expect(await readEmailOtpContext('signup')).toBeNull();
  });

  it('rejects a valid cookie after disabling the feature and at its expiry', async () => {
    await writeEmailOtpContext('login', payload);
    mocks.enabled = 'false';
    expect(await readEmailOtpContext('login')).toBeNull();
    mocks.enabled = 'true';
    vi.advanceTimersByTime(3600_000);
    expect(await readEmailOtpContext('login')).toBeNull();
  });
});
