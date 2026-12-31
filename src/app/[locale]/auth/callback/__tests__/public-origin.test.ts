import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';

const exchangeCodeForSession = vi.hoisted(() => vi.fn());
vi.mock('@supabase/ssr', () => ({
  createServerClient: () => ({ auth: { exchangeCodeForSession } }),
}));
vi.mock('@/lib/auth/identity-linking-server', () => ({ getIdentityLinkingConfig: vi.fn() }));
vi.mock('@/lib/auth/welcome-email', () => ({ scheduleWelcomeEmail: vi.fn() }));
vi.mock('@/i18n/routing', () => ({ routing: { locales: ['es', 'en', 'pt', 'fr'] } }));
vi.mock('@/lib/logger', () => ({ logger: { warn: vi.fn() } }));
vi.mock('@/env', () => ({
  env: {
    SITE_URL: 'https://www.example.com',
    NEXT_PUBLIC_SUPABASE_URL: 'http://localhost:54321',
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'fixture-key',
  },
}));

import { GET } from '../route';

// `next start` builds request.url from its own address, not from the proxy's.
async function location(query: string): Promise<string | null> {
  const response = await GET(new NextRequest(`https://localhost:3000/es/auth/callback${query}`), {
    params: Promise.resolve({ locale: 'es' }),
  });
  return response.headers.get('location');
}

beforeEach(() => {
  exchangeCodeForSession.mockResolvedValue({
    data: { user: { id: 'fixture-user', identities: [{ provider: 'google' }] } },
    error: null,
  });
});

it('finishes an OAuth sign-in on the public origin', async () => {
  await expect(location('?code=fixture&next=/es/dashboard/account')).resolves.toBe(
    'https://www.example.com/es/dashboard/account',
  );
});

it('reports a failed sign-in on the public origin', async () => {
  await expect(location('')).resolves.toBe('https://www.example.com/es/login?error=missing_code');
  exchangeCodeForSession.mockResolvedValue({ data: {}, error: { code: 'bad_code' } });
  await expect(location('?code=fixture')).resolves.toBe(
    'https://www.example.com/es/login?error=exchange_failed',
  );
});
