import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  enabled: true,
  client: vi.fn(),
  exchange: vi.fn(),
  rpc: vi.fn(),
  welcome: vi.fn(),
}));

vi.mock('@supabase/ssr', () => ({ createServerClient: mocks.client }));
vi.mock('@/config/app.config', () => ({
  appConfig: {
    features: {
      get saml() {
        return mocks.enabled;
      },
    },
  },
}));
vi.mock('@/i18n/routing', () => ({ routing: { locales: ['es', 'en', 'pt', 'fr'] } }));
vi.mock('@/lib/auth/identity-linking-server', () => ({ getIdentityLinkingConfig: () => null }));
vi.mock('@/lib/logger', () => ({ logger: { warn: vi.fn() } }));
vi.mock('@/lib/auth/welcome-email', () => ({ scheduleWelcomeEmail: mocks.welcome }));
vi.mock('@/env', () => ({
  env: {
    SITE_URL: 'http://localhost:3000',
    NEXT_PUBLIC_SUPABASE_URL: 'http://localhost:54321',
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'fixture-key',
  },
}));

import { GET } from '../route';

const provider = '64000000-0000-0000-0000-000000000010';
const token = 'a'.repeat(64);
const invitation = `/es/auth/accept-invitation?token=${token}`;

function callback(fields: Record<string, string>) {
  const params = new URLSearchParams({ code: 'fixture', ...fields });
  return GET(new NextRequest(`http://localhost:3000/es/auth/callback?${params}`), {
    params: Promise.resolve({ locale: 'es' }),
  });
}

describe('SAML callback admission', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.enabled = true;
    mocks.exchange.mockResolvedValue({
      data: { user: { identities: [{ provider: `sso:${provider}` }] } },
      error: null,
    });
    mocks.client.mockImplementation(
      (
        _url,
        _key,
        options: {
          cookies: {
            setAll: (items: Array<{ name: string; value: string; options: object }>) => void;
          };
        },
      ) => ({
        auth: {
          exchangeCodeForSession: (code: string) => {
            options.cookies.setAll([
              { name: 'fixture-session', value: 'new-session', options: { path: '/' } },
            ]);
            return mocks.exchange(code);
          },
        },
        rpc: mocks.rpc,
      }),
    );
  });

  it('redirects the invited user and publishes cookies only after database admission', async () => {
    mocks.rpc.mockResolvedValue({ data: 'invited', error: null });
    const response = await callback({ samlProvider: provider, next: invitation });
    expect(mocks.rpc).toHaveBeenCalledWith('saml_admission_status', { p_invitation_token: token });
    expect(response.headers.get('location')).toBe(`http://localhost:3000${invitation}`);
    expect(response.cookies.get('fixture-session')?.value).toBe('new-session');
    expect(mocks.welcome).toHaveBeenCalledOnce();
  });

  it('rejects an uninvited user, another provider and a generic callback without setting cookies', async () => {
    mocks.rpc.mockResolvedValue({ data: 'denied', error: null });
    const callbacks: Array<Record<string, string>> = [
      { samlProvider: provider },
      { samlProvider: 'other-provider' },
      {},
    ];
    for (const input of callbacks) {
      const response = await callback(input);
      expect(response.headers.get('location')).toContain('saml_admission_required');
      expect(response.cookies.get('fixture-session')).toBeUndefined();
    }
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith('saml_admission_status', {
      p_invitation_token: '',
    });
    expect(mocks.welcome).not.toHaveBeenCalled();
  });

  it('blocks direct callbacks with the flag off and preserves ordinary OAuth redirects', async () => {
    mocks.enabled = false;
    const disabled = await callback({ samlProvider: provider });
    expect(disabled.headers.get('location')).toContain('saml_admission_required');
    expect(mocks.exchange).not.toHaveBeenCalled();

    mocks.exchange.mockResolvedValue({
      data: { user: { identities: [{ provider: 'google' }] } },
      error: null,
    });
    const ordinary = await callback({ next: '/es/dashboard/account' });
    expect(ordinary.headers.get('location')).toBe('http://localhost:3000/es/dashboard/account');
    expect(ordinary.cookies.get('fixture-session')?.value).toBe('new-session');
    expect(mocks.rpc).not.toHaveBeenCalled();
    // The DB claim inside scheduleWelcomeEmail decides whether this is the first sign-in.
    expect(mocks.welcome).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ rpc: mocks.rpc }),
      expect.objectContaining({ identities: [{ provider: 'google' }] }),
      'es',
    );
  });

  it('denies sign-in without publishing cookies when the admission service is unreachable', async () => {
    mocks.rpc.mockRejectedValue(new Error('admission service unavailable'));

    const response = await callback({ samlProvider: provider, next: invitation });

    expect(response.headers.get('location')).toContain('saml_admission_required');
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.cookies.get('fixture-session')).toBeUndefined();
  });
});
