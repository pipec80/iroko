import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  setCookie: vi.fn(),
  lookup: vi.fn(),
  emailOtpEnabled: vi.fn(),
  authFetch: vi.fn(),
}));

vi.mock('next/headers', () => ({
  cookies: async () => ({ getAll: () => [], set: mocks.setCookie, delete: vi.fn() }),
  headers: async () => new Headers(),
}));
vi.mock('next-intl/server', () => ({ getLocale: vi.fn(async () => 'es') }));
vi.mock('@/i18n/routing', () => ({
  redirect: vi.fn(),
  routing: { locales: ['es', 'en', 'pt', 'fr'] },
}));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ rpc: mocks.lookup }) }));
vi.mock('@/lib/auth/email-otp-context', () => ({
  emailOtpEnabled: mocks.emailOtpEnabled,
  readEmailOtpContext: vi.fn(),
  writeEmailOtpContext: vi.fn(),
  clearEmailOtpContext: vi.fn(),
}));
vi.mock('@/lib/auth/welcome-email', () => ({ scheduleWelcomeEmail: vi.fn() }));
vi.mock('@/lib/auth/recover-mfa', () => ({ recoverMfa: vi.fn() }));
vi.mock('@/lib/analytics/server', () => ({ captureServer: vi.fn() }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('@/env', () => ({
  env: {
    SITE_URL: 'http://localhost:3000',
    NODE_ENV: 'test',
    NEXT_PUBLIC_SUPABASE_URL: 'http://localhost:54321',
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'test-anon-key',
  },
}));

import { forgotPasswordAction, magicLinkAction, resendConfirmationAction } from '../actions';

const actions = { forgotPasswordAction, magicLinkAction, resendConfirmationAction };

// Uses the real Supabase client: it stores a PKCE cookie before it contacts Auth.
describe('email requests and response cookies', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.authFetch.mockImplementation(async () => Response.json({}));
    vi.stubGlobal('fetch', mocks.authFetch);
  });

  describe.each([true, false])('with email OTP enabled: %s', (otpEnabled) => {
    it.each(['forgotPasswordAction', 'magicLinkAction', 'resendConfirmationAction'] as const)(
      '%s sets the same cookies for every account state',
      async (name) => {
        mocks.emailOtpEnabled.mockReturnValue(otpEnabled);
        const seen: Record<string, string[]> = {};
        for (const state of ['missing', 'pending', 'confirmed']) {
          mocks.setCookie.mockClear();
          mocks.lookup.mockResolvedValue({ data: state, error: null });
          const fields = new FormData();
          fields.set('email', 'ana@example.com');
          await actions[name]({}, fields);
          seen[state] = mocks.setCookie.mock.calls.map(([cookie]) => String(cookie));
        }

        expect(mocks.authFetch).toHaveBeenCalled();
        expect(seen).toEqual({ missing: [], pending: [], confirmed: [] });
      },
    );

    it.each(['forgotPasswordAction', 'magicLinkAction', 'resendConfirmationAction'] as const)(
      '%s sets no cookie when Auth limits a registered address',
      async (name) => {
        mocks.emailOtpEnabled.mockReturnValue(otpEnabled);
        mocks.lookup.mockResolvedValue({ data: 'confirmed', error: null });
        mocks.authFetch.mockImplementation(async () =>
          Response.json({ code: 'over_email_send_rate_limit', msg: 'limited' }, { status: 429 }),
        );
        const fields = new FormData();
        fields.set('email', 'ana@example.com');
        await actions[name]({}, fields);

        expect(mocks.authFetch).toHaveBeenCalled();
        expect(mocks.setCookie).not.toHaveBeenCalled();
      },
    );
  });
});
