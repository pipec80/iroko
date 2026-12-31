import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { createClient, env, signOut, logError } = vi.hoisted(() => ({
  env: { SITE_URL: 'http://localhost:3000' },
  createClient: vi.fn(),
  signOut: vi.fn(),
  logError: vi.fn(),
}));

vi.mock('@/env', () => ({ env }));
vi.mock('@/lib/supabase/server', () => ({ createClient }));
vi.mock('@/lib/logger', () => ({ logger: { error: logError } }));

import { POST } from '../route';

const origin = 'http://localhost:3000';
const login = `${origin}/es/login`;
const context = { params: Promise.resolve({ locale: 'es' }) };

function logoutRequest(requestOrigin?: string, next?: string): NextRequest {
  const url = new URL('/es/auth/logout', origin);
  if (next) url.searchParams.set('next', next);
  return new NextRequest(url, {
    method: 'POST',
    headers: requestOrigin ? { origin: requestOrigin } : undefined,
  });
}

describe('logout route', () => {
  beforeEach(() => {
    env.SITE_URL = origin;
    createClient.mockClear();
    createClient.mockResolvedValue({ auth: { signOut } });
    signOut.mockResolvedValue({ error: null });
  });

  it('rejects other origins before signing out', async () => {
    const response = await POST(logoutRequest('https://other.example'), context);

    expect(response.status).toBe(403);
    expect(createClient).not.toHaveBeenCalled();
    expect(signOut).not.toHaveBeenCalled();
  });

  it('accepts the public origin behind a proxy and rejects the internal one', async () => {
    env.SITE_URL = 'https://www.example.com';

    const accepted = await POST(logoutRequest('https://www.example.com'), context);
    expect(accepted.status).toBe(303);
    expect(accepted.headers.get('location')).toBe('https://www.example.com/es/login');

    expect((await POST(logoutRequest(origin), context)).status).toBe(403);
  });

  it('signs out and preserves a valid same-locale invitation', async () => {
    const invitation = `/es/auth/accept-invitation?token=${'a'.repeat(64)}`;
    const expected = new URL(login);
    expected.searchParams.set('next', invitation);

    const response = await POST(logoutRequest(origin, invitation), context);

    expect(signOut).toHaveBeenCalledOnce();
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe(expected.href);
  });

  it('redirects to login without restoring a continuation outside the locale', async () => {
    const response = await POST(
      logoutRequest(undefined, `/en/auth/accept-invitation?token=${'a'.repeat(64)}`),
      context,
    );

    expect(signOut).toHaveBeenCalledOnce();
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe(login);
  });

  it('logs a failed sign-out and keeps the login redirect', async () => {
    signOut.mockResolvedValue({ error: { code: 'session_not_found' } });

    const response = await POST(logoutRequest(origin), context);

    expect(logError).toHaveBeenCalledWith(
      { action: 'auth.signOut', code: 'session_not_found' },
      'Sign-out failed',
    );
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe(login);
  });
});
