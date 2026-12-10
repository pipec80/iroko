import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  config: vi.fn(),
  getClaims: vi.fn(),
  exchange: vi.fn(),
  client: vi.fn(),
}));

vi.mock('@supabase/ssr', () => ({ createServerClient: mocks.client }));
vi.mock('@/lib/auth/identity-linking-server', () => ({ getIdentityLinkingConfig: mocks.config }));
vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn() }));
vi.mock('@/i18n/routing', () => ({ routing: { locales: ['es', 'en', 'pt', 'fr'] } }));
vi.mock('@/lib/logger', () => ({ logger: { warn: vi.fn() } }));
vi.mock('@/env', () => ({
  env: {
    SITE_URL: 'http://localhost:3000',
    NEXT_PUBLIC_SUPABASE_URL: 'http://localhost:54321',
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'fixture-key',
  },
}));

import { signLinkIntent } from '@/lib/auth/identity-linking';
import { GET } from '../route';

const session = { userId: 'fixture-user', sessionId: 'fixture-session' };
const stateSecret = 'b'.repeat(64);

function callback(params: Record<string, string>) {
  const query = new URLSearchParams({
    linkIntent: signLinkIntent(session, stateSecret),
    ...params,
  });
  return GET(new NextRequest(`http://localhost:3000/es/auth/callback?${query}`), {
    params: Promise.resolve({ locale: 'es' }),
  });
}

describe('Google linking callback', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.config.mockReturnValue({ stateSecret });
    mocks.getClaims.mockResolvedValue({
      data: {
        claims: {
          sub: session.userId,
          session_id: session.sessionId,
          aal: 'aal1',
          amr: [{ method: 'password', timestamp: Math.floor(Date.now() / 1000) }],
        },
      },
    });
    mocks.client.mockImplementation(
      (
        _url,
        _key,
        options: {
          cookies: {
            setAll: (entries: { name: string; value: string; options: object }[]) => void;
          };
        },
      ) => ({
        auth: {
          getClaims: mocks.getClaims,
          exchangeCodeForSession: async (code: string) => {
            options.cookies.setAll([
              { name: 'fixture-session', value: 'new-session', options: { path: '/' } },
            ]);
            return mocks.exchange(code);
          },
        },
      }),
    );
  });

  it('commits refreshed cookies only for the original account with the Google identity', async () => {
    mocks.exchange.mockResolvedValue({
      data: { user: { id: session.userId, identities: [{ provider: 'google' }] } },
      error: null,
    });
    const response = await callback({
      code: 'fixture-code',
      next: 'https://external.example.test',
    });
    expect(response.headers.get('location')).toBe(
      'http://localhost:3000/es/dashboard/account?tab=security&identityLink=linked',
    );
    expect(response.cookies.get('fixture-session')?.value).toBe('new-session');
    expect(response.headers.get('cache-control')).toBe('private, no-store');
  });

  it('discards cookies on an account mismatch and on provider cancellation', async () => {
    mocks.exchange.mockResolvedValue({
      data: { user: { id: 'other-account', identities: [{ provider: 'google' }] } },
      error: null,
    });
    const mismatch = await callback({ code: 'fixture-code' });
    expect(mismatch.headers.get('location')).toContain('identityLink=failed');
    expect(mismatch.cookies.get('fixture-session')).toBeUndefined();

    mocks.exchange.mockClear();
    const cancellation = await callback({ error: 'access_denied' });
    expect(cancellation.headers.get('location')).toContain('identityLink=cancelled');
    expect(mocks.exchange).not.toHaveBeenCalled();
  });

  it('rejects the callback while the feature is off or the browser intent is invalid', async () => {
    mocks.config.mockReturnValueOnce(null);
    const disabled = await callback({ code: 'fixture-code' });
    const invalid = await callback({ code: 'fixture-code', linkIntent: 'invalid' });
    expect(disabled.headers.get('location')).toContain('identityLink=failed');
    expect(invalid.headers.get('location')).toContain('identityLink=failed');
    expect(mocks.exchange).not.toHaveBeenCalled();
  });
});
