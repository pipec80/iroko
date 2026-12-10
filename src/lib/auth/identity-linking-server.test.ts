import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const settings = vi.hoisted(() => ({
  AUTH_IDENTITY_LINKING_ENABLED: 'true',
  AUTH_IDENTITY_LINKING_INTERNAL_URL: 'https://private.example.test',
  AUTH_IDENTITY_LINKING_STATE_SECRET: 'c'.repeat(64),
  NEXT_PUBLIC_SUPABASE_URL: 'https://public.example.test',
  LOCAL_VALIDATION: undefined as string | undefined,
}));

vi.mock('server-only', () => ({}));
vi.mock('@/env', () => ({ env: settings }));

import { getIdentityLinkingConfig } from './identity-linking-server';

describe('private Auth transport for Google linking', () => {
  beforeEach(() => {
    settings.AUTH_IDENTITY_LINKING_ENABLED = 'true';
    settings.AUTH_IDENTITY_LINKING_INTERNAL_URL = 'https://private.example.test';
  });
  afterEach(() => vi.unstubAllGlobals());

  it('rejects the public endpoint and the disabled feature', () => {
    settings.AUTH_IDENTITY_LINKING_INTERNAL_URL = settings.NEXT_PUBLIC_SUPABASE_URL;
    expect(getIdentityLinkingConfig()).toBeNull();
    settings.AUTH_IDENTITY_LINKING_INTERNAL_URL = 'https://private.example.test';
    settings.AUTH_IDENTITY_LINKING_ENABLED = 'false';
    expect(getIdentityLinkingConfig()).toBeNull();
  });

  it('sends only identity mutations to the private origin and refuses upstream redirects', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);
    const config = getIdentityLinkingConfig();
    if (!config) throw new Error('Lab config missing');

    await config.authFetch('https://public.example.test/auth/v1/user/identities/fixture-id', {
      method: 'DELETE',
      headers: { Authorization: 'Bearer fixture-session' },
    });
    await config.authFetch('https://public.example.test/auth/v1/user');
    const [mutation, options] = fetchMock.mock.calls[0] ?? [];
    expect(mutation.url).toBe('https://private.example.test/auth/v1/user/identities/fixture-id');
    expect(mutation.method).toBe('DELETE');
    expect(mutation.headers.get('Authorization')).toBe('Bearer fixture-session');
    expect(options?.redirect).toBe('error');
    expect(fetchMock.mock.calls[1]?.[0].url).toBe('https://public.example.test/auth/v1/user');
  });
});
