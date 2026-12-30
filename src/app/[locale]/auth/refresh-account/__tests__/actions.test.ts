import {
  AuthApiError,
  AuthRetryableFetchError,
  AuthSessionMissingError,
} from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { retryAccountSession } from '../actions';

const { refreshSession, redirect, readCookies, deleteCookie } = vi.hoisted(() => ({
  refreshSession: vi.fn(),
  readCookies: vi.fn(),
  deleteCookie: vi.fn(),
  redirect: vi.fn((path: string) => {
    throw new Error(path);
  }),
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn().mockResolvedValue({ auth: { refreshSession } }),
}));
vi.mock('@/lib/logger', () => ({ logger: { warn: vi.fn() } }));
vi.mock('@/env', () => ({ env: { NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321' } }));
vi.mock('next/headers', () => ({
  cookies: vi.fn().mockResolvedValue({ getAll: readCookies, delete: deleteCookie }),
}));
vi.mock('next-intl/server', () => ({ getLocale: vi.fn().mockResolvedValue('fr') }));
vi.mock('next/navigation', () => ({ redirect }));

describe('retryAccountSession', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    readCookies.mockReturnValue([]);
  });

  it('opens the localized dashboard after the current session is refreshed', async () => {
    refreshSession.mockResolvedValue({ data: { session: {} }, error: null });

    await expect(retryAccountSession()).rejects.toThrow('/fr/dashboard');
    expect(refreshSession).toHaveBeenCalledExactlyOnceWith();
  });

  it('redirects to login if there is no session to renew', async () => {
    refreshSession.mockResolvedValue({
      data: { session: null },
      error: new AuthSessionMissingError(),
    });

    await expect(retryAccountSession()).rejects.toThrow('/fr/login');
    expect(refreshSession).toHaveBeenCalledExactlyOnceWith();
  });

  it('leaves retry available after an operational failure', async () => {
    refreshSession.mockResolvedValue({
      data: { session: null },
      error: new AuthRetryableFetchError('fixture', 503),
    });

    await expect(retryAccountSession()).rejects.toThrow('/fr/auth/refresh-account?retry=failed');
    expect(refreshSession).toHaveBeenCalledExactlyOnceWith();
  });

  it('clears only the obsolete project session after a terminal refresh rejection', async () => {
    refreshSession.mockResolvedValue({
      data: { session: null },
      error: new AuthApiError('fixture', 401, 'refresh_token_not_found'),
    });
    readCookies.mockReturnValue([
      { name: 'sb-127-auth-token.0' },
      { name: 'sb-127-auth-token.1' },
      { name: 'sb-other-auth-token' },
      { name: 'NEXT_LOCALE' },
    ]);

    await expect(retryAccountSession()).rejects.toThrow('/fr/login');
    expect(deleteCookie.mock.calls).toEqual([['sb-127-auth-token.0'], ['sb-127-auth-token.1']]);
  });
});
