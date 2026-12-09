import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  headers: vi.fn(),
  createServerClient: vi.fn(),
}));

vi.mock('next/headers', () => ({
  cookies: async () => ({ getAll: () => [] }),
  headers: mocks.headers,
}));
vi.mock('@supabase/ssr', () => ({ createServerClient: mocks.createServerClient }));
vi.mock('@/env', () => ({
  env: {
    NEXT_PUBLIC_SUPABASE_URL: 'http://localhost:54321',
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'test-key',
  },
}));

import { createClient } from './server';

describe('request-scoped Supabase client', () => {
  beforeEach(() => vi.clearAllMocks());

  it('propagates only the browser user agent and retains the supplied fetch', async () => {
    const browser = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)';
    mocks.headers.mockResolvedValue(new Headers({ 'user-agent': browser, 'x-test': 'ignored' }));
    const authFetch = vi.fn<typeof fetch>();

    await createClient(authFetch);

    expect(mocks.createServerClient.mock.calls[0]?.[2]?.global).toEqual({
      fetch: authFetch,
      headers: { 'User-Agent': browser },
    });
  });
});
