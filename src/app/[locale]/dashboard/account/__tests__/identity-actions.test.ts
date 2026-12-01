import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  config: vi.fn(),
  getClaims: vi.fn(),
  getUser: vi.fn(),
  linkIdentity: vi.fn(),
  unlinkIdentity: vi.fn(),
  redirect: vi.fn(),
}));

vi.mock('@/lib/auth/identity-linking-server', () => ({ getIdentityLinkingConfig: mocks.config }));
vi.mock('@/lib/supabase/server', () => ({
  createClient: () => ({
    auth: {
      getClaims: mocks.getClaims,
      getUser: mocks.getUser,
      linkIdentity: mocks.linkIdentity,
      unlinkIdentity: mocks.unlinkIdentity,
    },
  }),
}));
vi.mock('@/lib/logger', () => ({ logger: { warn: vi.fn() } }));
vi.mock('@/env', () => ({ env: { SITE_URL: 'https://app.example.test' } }));
vi.mock('next-intl/server', () => ({ getLocale: async () => 'es' }));
vi.mock('next/navigation', () => ({ redirect: mocks.redirect }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

import { linkGoogleAction, unlinkGoogleAction } from '../identity-actions';

const googleIdentity = { provider: 'google', identity_id: 'google-fixture' };
const emailIdentity = { provider: 'email', identity_data: { email: 'owned@example.test' } };
const user = { id: 'fixture-user', email: 'owned@example.test', email_confirmed_at: 'confirmed' };

describe('Google identity mutations', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.config.mockReturnValue({ stateSecret: 'd'.repeat(64) });
    mocks.getClaims.mockResolvedValue({
      data: {
        claims: {
          sub: user.id,
          session_id: 'fixture-session',
          aal: 'aal1',
          amr: [{ method: 'password', timestamp: Math.floor(Date.now() / 1000) }],
        },
      },
    });
    mocks.getUser.mockResolvedValue({ data: { user: { ...user, identities: [emailIdentity] } } });
  });

  it('denies direct calls when the linking flag is disabled', async () => {
    mocks.config.mockReturnValue(null);
    await expect(linkGoogleAction({})).resolves.toEqual({ status: 'unavailable' });
    await expect(unlinkGoogleAction({})).resolves.toEqual({ status: 'unavailable' });
    expect(mocks.getClaims).not.toHaveBeenCalled();
  });

  it('sends authenticated Google operations to an account-bound PKCE callback', async () => {
    mocks.linkIdentity.mockResolvedValue({
      data: { url: 'https://accounts.google.com/o/oauth2/v2/auth' },
    });
    mocks.redirect.mockImplementation(() => {
      throw new Error('NEXT_REDIRECT');
    });
    await expect(linkGoogleAction({})).rejects.toThrow('NEXT_REDIRECT');
    const native = mocks.linkIdentity.mock.calls[0]?.[0];
    expect(native.provider).toBe('google');
    const callback = new URL(native.options.redirectTo);
    expect(callback.pathname).toBe('/es/auth/callback');
    expect(callback.searchParams.has('linkIntent')).toBe(true);
    expect(mocks.redirect).toHaveBeenCalledWith('https://accounts.google.com/o/oauth2/v2/auth');
  });

  it('requires a verified fallback and sends only the owned Google identity to GoTrue', async () => {
    mocks.getUser.mockResolvedValueOnce({
      data: { user: { ...user, identities: [googleIdentity] } },
    });
    await expect(unlinkGoogleAction({})).resolves.toEqual({ status: 'lastAccess' });
    expect(mocks.unlinkIdentity).not.toHaveBeenCalled();

    mocks.getUser.mockResolvedValueOnce({
      data: { user: { ...user, identities: [googleIdentity, emailIdentity] } },
    });
    mocks.unlinkIdentity.mockResolvedValue({ error: null });
    await expect(unlinkGoogleAction({})).resolves.toEqual({ status: 'unlinked' });
    expect(mocks.unlinkIdentity).toHaveBeenCalledExactlyOnceWith(googleIdentity);
  });
});
