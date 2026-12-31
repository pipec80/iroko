import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  adminRpc: vi.fn(),
  signInWithSSO: vi.fn(),
  redirect: vi.fn((target: string): never => {
    throw new Error(`REDIRECT ${target}`);
  }),
  features: { saml: true },
}));

vi.mock('next/navigation', () => ({ redirect: mocks.redirect }));
vi.mock('next-intl/server', () => ({ getLocale: vi.fn(async () => 'es') }));
vi.mock('@/config/app.config', () => ({ appConfig: { features: mocks.features } }));
vi.mock('@/env', () => ({ env: { SITE_URL: 'http://localhost:3000' } }));
vi.mock('@/lib/logger', () => ({ logger: { warn: vi.fn() } }));
vi.mock('@/lib/auth/saml-entry', () => ({ samlInvitation: () => null }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ rpc: mocks.adminRpc }) }));
vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({ auth: { signInWithSSO: mocks.signInWithSSO } })),
}));

import { startSamlSignIn } from '../actions';

const UNAVAILABLE = 'REDIRECT /es/sso?error=unavailable';

function organization(slug: string): FormData {
  const fields = new FormData();
  fields.set('organization', slug);
  return fields;
}

describe('startSamlSignIn', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.features.saml = true;
    mocks.adminRpc.mockResolvedValue({ data: 'provider-1', error: null });
    mocks.signInWithSSO.mockResolvedValue({
      data: { url: 'https://idp.example.com/start' },
      error: null,
    });
  });

  it.each([
    [
      'an unknown organization or one without SAML',
      () => mocks.adminRpc.mockResolvedValue({ data: null, error: null }),
    ],
    [
      'a failed lookup',
      () => mocks.adminRpc.mockResolvedValue({ data: null, error: { code: '42501' } }),
    ],
    [
      'an Auth error',
      () =>
        mocks.signInWithSSO.mockResolvedValue({
          data: null,
          error: { code: 'sso_provider_not_found' },
        }),
    ],
    ['the module being off', () => (mocks.features.saml = false)],
  ])('gives the same answer for %s', async (_name, arrange) => {
    arrange();
    await expect(startSamlSignIn(organization('acme'))).rejects.toThrow(UNAVAILABLE);
  });

  it('gives the same answer for a malformed organization without looking it up', async () => {
    await expect(startSamlSignIn(organization('acme; drop'))).rejects.toThrow(UNAVAILABLE);
    expect(mocks.adminRpc).not.toHaveBeenCalled();
  });

  it('continues to the provider of a configured organization', async () => {
    await expect(startSamlSignIn(organization('Acme'))).rejects.toThrow(
      'REDIRECT https://idp.example.com/start',
    );
    expect(mocks.adminRpc).toHaveBeenCalledWith('saml_provider_for_organization', {
      p_slug: 'acme',
    });
  });
});
