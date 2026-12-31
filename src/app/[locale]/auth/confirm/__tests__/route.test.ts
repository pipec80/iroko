import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { verifyOtp, createServerClient, emailOtpEnabled } = vi.hoisted(() => ({
  verifyOtp: vi.fn(),
  createServerClient: vi.fn(),
  emailOtpEnabled: vi.fn(),
}));

vi.mock('@supabase/ssr', () => ({ createServerClient }));
vi.mock('@/i18n/routing', () => ({ routing: { locales: ['es', 'en', 'fr', 'pt'] } }));
vi.mock('@/env', () => ({
  env: {
    SITE_URL: 'http://localhost:3000',
    NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321',
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'publishable',
  },
}));
vi.mock('@/lib/email', () => ({ emailEnabled: () => true, sendWelcomeEmail: vi.fn() }));
vi.mock('@/lib/auth/email-otp-context', () => ({ emailOtpEnabled }));
vi.mock('@/lib/logger', () => ({ logger: { warn: vi.fn() } }));

import { GET } from '../route';
import { must } from '@/test/must';

const params = { params: Promise.resolve({ locale: 'es' }) };

function emailChangeRequest() {
  return new NextRequest(
    'http://localhost:3000/es/auth/confirm?type=email_change&token_hash=test&next=%2Fes%2Fdashboard',
  );
}

describe('signup links when numeric confirmation is available', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    createServerClient.mockReturnValue({ auth: { verifyOtp } });
  });

  it.each(['signup', 'email'])('redirects old %s links to request a code', async (type) => {
    emailOtpEnabled.mockReturnValue(true);
    const invitation = `/es/auth/accept-invitation?token=${'a'.repeat(64)}`;
    const request = new NextRequest(
      `http://localhost:3000/es/auth/confirm?type=${type}&token_hash=test&next=${encodeURIComponent(invitation)}`,
    );
    const response = await GET(request, params);
    const destination = new URL(must(response.headers.get('location')));

    expect(destination.pathname).toBe('/es/login');
    expect(destination.searchParams.get('error')).toBe('signup_code_required');
    expect(destination.searchParams.get('next')).toBe(invitation);
    expect(destination.searchParams.has('token_hash')).toBe(false);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(createServerClient).not.toHaveBeenCalled();
  });

  it.each([
    ['signup', false],
    ['email', false],
    ['magiclink', true],
    ['recovery', true],
    ['invite', true],
    ['email_change', true],
  ] as const)('passes %s links to GoTrue with OTP mode %s', async (type, enabled) => {
    emailOtpEnabled.mockReturnValue(enabled);
    verifyOtp.mockResolvedValue({ data: { user: null, session: null }, error: null });
    const request = new NextRequest(
      `http://localhost:3000/es/auth/confirm?type=${type}&token_hash=test`,
    );

    await GET(request, params);

    expect(verifyOtp).toHaveBeenCalledExactlyOnceWith({ token_hash: 'test', type });
  });
});

describe('email change confirmation', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    createServerClient.mockReturnValue({ auth: { verifyOtp } });
  });

  it('returns to Profile with a pending status after one confirmation', async () => {
    verifyOtp.mockResolvedValue({ data: { session: null, user: null }, error: null });

    const response = await GET(emailChangeRequest(), params);

    expect(verifyOtp).toHaveBeenCalledWith({ token_hash: 'test', type: 'email_change' });
    expect(response.headers.get('location')).toBe(
      'http://localhost:3000/es/dashboard/account?tab=security&emailChange=pending',
    );
    expect(response.headers.get('cache-control')).toBe('private, no-store');
  });

  it('returns to Profile after the final confirmation and preserves the new session cookie', async () => {
    createServerClient.mockImplementation((_url, _key, options) => ({
      auth: {
        verifyOtp: async () => {
          options.cookies.setAll([
            { name: 'test-session', value: 'renewed', options: { path: '/' } },
          ]);
          return { data: { session: { access_token: 'test' } }, error: null };
        },
      },
    }));

    const response = await GET(emailChangeRequest(), params);

    expect(response.headers.get('location')).toBe(
      'http://localhost:3000/es/dashboard/account?tab=security&emailChange=complete',
    );
    expect(response.cookies.get('test-session')?.value).toBe('renewed');
    expect(response.headers.get('cache-control')).toBe('private, no-store');
  });

  it('does not display a successful update after a rejected confirmation', async () => {
    verifyOtp.mockResolvedValue({
      data: { session: null, user: null },
      error: { code: 'otp_expired', message: 'Expired' },
    });

    const response = await GET(emailChangeRequest(), params);

    expect(response.headers.get('location')).toBe(
      'http://localhost:3000/es/login?error=confirmation_failed',
    );
  });
});
