import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createServerClient } from '@supabase/ssr';
import { NextRequest } from 'next/server';

type CookieWriter = (
  cookies: { name: string; value: string; options: { path: string; httpOnly: boolean } }[],
  headers?: Record<string, string>,
) => void;

const mocks = vi.hoisted(() => ({
  getClaims: vi.fn(),
  getUser: vi.fn(),
  signOut: vi.fn(),
  rpc: vi.fn(),
  refreshSession: vi.fn(),
  writeCookies: undefined as CookieWriter | undefined,
}));

vi.mock('@supabase/ssr', () => ({
  createServerClient: vi.fn(
    (_url: string, _key: string, options: { cookies: { setAll: CookieWriter } }) => {
      mocks.writeCookies = options.cookies.setAll;
      return {
        rpc: mocks.rpc,
        auth: {
          getClaims: mocks.getClaims,
          getUser: mocks.getUser,
          signOut: mocks.signOut,
          refreshSession: mocks.refreshSession,
        },
      };
    },
  ),
}));

// El routing real importa next/navigation — para lógica pura basta la forma.
vi.mock('@/i18n/routing', () => ({
  routing: { locales: ['en', 'es'], defaultLocale: 'es' },
}));

vi.mock('@/env', () => ({
  env: {
    NEXT_PUBLIC_SUPABASE_URL: 'http://localhost:54321',
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'test-anon-key',
  },
}));

vi.mock('@/config/app.config', () => ({
  appConfig: { features: { onboarding: true, saml: false } },
}));

import { appConfig } from '@/config/app.config';

import { updateSession } from './middleware';

// ─── Helpers ────────────────────────────────────────────────────────────────

function makeRequest(path: string): NextRequest {
  return new NextRequest(`http://localhost:3000${path}`);
}

function mockSession() {
  mocks.getClaims.mockResolvedValue({ data: { claims: { sub: 'user-uuid-1' } } });
}

function mockNoSession() {
  mocks.getClaims.mockResolvedValue({ data: null });
}

/** MFA enrolled but still at aal1 — the TOTP challenge is pending. */
function mockMfaPendingSession() {
  mocks.getClaims.mockResolvedValue({
    data: { claims: { sub: 'user-uuid-1', aal: 'aal1', app_metadata: { mfa_enrolled: true } } },
  });
}

/** MFA enrolled and completed — aal2. */
function mockAal2Session() {
  mocks.getClaims.mockResolvedValue({
    data: { claims: { sub: 'user-uuid-1', aal: 'aal2', app_metadata: { mfa_enrolled: true } } },
  });
}

/** onboarding_completed=false, claim ausente cuando se omite el argumento. */
function mockOnboardingSession(onboardingCompleted?: boolean) {
  mocks.getClaims.mockResolvedValue({
    data: {
      claims: {
        sub: 'user-uuid-1',
        app_metadata:
          onboardingCompleted === undefined ? {} : { onboarding_completed: onboardingCompleted },
      },
    },
  });
}

describe('updateSession', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    appConfig.features.onboarding = true;
    appConfig.features.saml = false;
  });

  it('keeps the browser user agent when the proxy refreshes a session', async () => {
    mockSession();
    const userAgent = 'Mozilla/5.0 (iPhone)';
    const request = new NextRequest('http://localhost:3000/es/dashboard', {
      headers: { 'user-agent': userAgent },
    });

    await updateSession(request);

    expect(vi.mocked(createServerClient).mock.calls[0]?.[2]?.global?.headers).toEqual({
      'User-Agent': userAgent,
    });
  });

  describe('existing SAML sessions', () => {
    beforeEach(() => {
      mocks.getClaims.mockResolvedValue({
        data: {
          claims: {
            sub: 'saml-user',
            app_metadata: { providers: ['sso:organization-provider'] },
          },
        },
      });
      mocks.signOut.mockResolvedValue({ error: null });
    });

    it('allows the dashboard only when the organization still admits the session', async () => {
      appConfig.features.saml = true;
      mocks.rpc.mockResolvedValue({ data: 'member', error: null });

      const result = await updateSession(makeRequest('/es/dashboard'));

      expect(result.status).toBe(200);
      expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith('saml_admission_status', {
        p_invitation_token: '',
      });
      expect(mocks.signOut).not.toHaveBeenCalled();
    });

    it.each([
      ['membership removed', { data: 'denied', error: null }],
      ['admission check failed', { data: null, error: { code: 'PGRST000' } }],
    ])('closes the browser session when %s', async (_reason, admission) => {
      appConfig.features.saml = true;
      mocks.rpc.mockResolvedValue(admission);
      mocks.signOut.mockImplementationOnce(async () => {
        mocks.writeCookies?.(
          [{ name: 'auth-session', value: '', options: { path: '/', httpOnly: true } }],
          { 'Cache-Control': 'private, no-cache, no-store, must-revalidate, max-age=0' },
        );
        return { error: null };
      });

      const result = await updateSession(makeRequest('/es/dashboard'));

      expect(result.status).toBe(307);
      expect(result.headers.get('location')).toBe(
        'http://localhost:3000/es/login?error=saml_admission_required',
      );
      expect(result.cookies.get('auth-session')?.value).toBe('');
      expect(result.headers.get('cache-control')).toContain('no-store');
      expect(mocks.signOut).toHaveBeenCalledExactlyOnceWith({ scope: 'local' });
    });

    it('closes an old SAML session while the feature is turned off', async () => {
      const result = await updateSession(makeRequest('/es/dashboard'));

      expect(result.status).toBe(307);
      expect(result.headers.get('location')).toContain('error=saml_admission_required');
      expect(mocks.rpc).not.toHaveBeenCalled();
      expect(mocks.signOut).toHaveBeenCalledExactlyOnceWith({ scope: 'local' });
    });

    it('blocks the dashboard and keeps the login notice visible during a service outage', async () => {
      appConfig.features.saml = true;
      mocks.rpc.mockRejectedValueOnce(new Error('admission service unavailable'));
      mocks.signOut.mockRejectedValueOnce(new Error('sign-out service unavailable'));

      const denied = await updateSession(makeRequest('/es/dashboard'));
      expect(denied.headers.get('location')).toBe(
        'http://localhost:3000/es/login?error=saml_admission_required',
      );
      expect(denied.headers.get('cache-control')).toBe('private, no-store');
      expect(mocks.signOut).toHaveBeenCalledExactlyOnceWith({ scope: 'local' });

      const login = await updateSession(makeRequest('/es/login?error=saml_admission_required'));
      expect(login.status).toBe(200);
      expect(login.headers.get('location')).toBeNull();
      expect(mocks.rpc).toHaveBeenCalledOnce();
    });
  });

  it('provisions a pending organization before opening the dashboard', async () => {
    mocks.getClaims
      .mockResolvedValueOnce({
        data: {
          claims: { sub: 'user-uuid-1', app_metadata: { organization_entry_state: 'pending' } },
        },
      })
      .mockResolvedValueOnce({
        data: {
          claims: { sub: 'user-uuid-1', app_metadata: { organization_entry_state: 'ready' } },
        },
      });
    mocks.rpc.mockResolvedValue({ data: 'team-id', error: null });
    mocks.refreshSession.mockImplementation(async () => {
      mocks.writeCookies?.(
        [{ name: 'test-session', value: 'ready', options: { path: '/', httpOnly: true } }],
        {},
      );
      return { error: null };
    });

    const response = await updateSession(makeRequest('/es/dashboard'));

    expect(mocks.rpc).toHaveBeenCalledWith('ensure_initial_organization');
    expect(mocks.refreshSession).toHaveBeenCalledOnce();
    expect(response.status).toBe(200);
    expect(response.headers.get('location')).toBeNull();
    expect(response.cookies.get('test-session')?.value).toBe('ready');
    expect(response.headers.get('x-middleware-request-cookie')).toContain('test-session=ready');
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
  });

  describe('refreshed response cookies', () => {
    it('redirects an expired dashboard form to the GET cleanup handler', async () => {
      mocks.getClaims.mockImplementation(async () => {
        mocks.writeCookies?.(
          [{ name: 'audit-session', value: 'refreshed', options: { path: '/', httpOnly: true } }],
          { 'Cache-Control': 'private, no-store' },
        );
        return {
          data: {
            claims: {
              sub: 'user',
              app_metadata: { impersonation_expires_at: '2000-01-01T00:00:00Z' },
            },
          },
        };
      });
      const request = new NextRequest('http://localhost:3000/es/dashboard/account', {
        method: 'POST',
        body: 'fixture',
      });

      const response = await updateSession(request);

      expect(response.status).toBe(303);
      expect(response.headers.get('location')).toBe(
        'http://localhost:3000/api/impersonation/expire?returnTo=%2Fes%2Fdashboard%2Faccount',
      );
      expect(response.cookies.get('audit-session')?.value).toBe('refreshed');
      expect(response.headers.get('cache-control')).toBe('private, no-store');
    });

    it.each([
      ['/es/dashboard', null],
      ['/es/dashboard', { sub: 'user', aal: 'aal1', app_metadata: { mfa_enrolled: true } }],
      ['/es/dashboard', { sub: 'user', app_metadata: { onboarding_completed: false } }],
      ['/es/dashboard/admin', { sub: 'user', app_metadata: { is_platform_admin: true } }],
      [
        '/es/dashboard',
        { sub: 'user', app_metadata: { impersonation_expires_at: '2000-01-01T00:00:00Z' } },
      ],
      ['/es/login', { sub: 'user' }],
    ])('preserves SDK cookies and cache headers on redirect %s (%j)', async (path, claims) => {
      mocks.getClaims.mockImplementation(async () => {
        mocks.writeCookies?.(
          [{ name: 'audit-session', value: 'refreshed', options: { path: '/', httpOnly: true } }],
          { 'Cache-Control': 'private, no-store', Expires: '0', Pragma: 'no-cache' },
        );
        return { data: claims ? { claims } : null };
      });
      const response = await updateSession(makeRequest(path));
      expect(response.status).toBe(307);
      expect(response.cookies.get('audit-session')).toMatchObject({
        value: 'refreshed',
        path: '/',
        httpOnly: true,
      });
      expect(response.headers.get('cache-control')).toBe('private, no-store');
      expect(response.headers.get('expires')).toBe('0');
      expect(response.headers.get('pragma')).toBe('no-cache');
    });
  });

  describe('unauthenticated requests', () => {
    it('redirects /es/dashboard to /es/login preserving the destination in next=', async () => {
      mockNoSession();
      const response = await updateSession(makeRequest('/es/dashboard'));

      expect(response.status).toBe(307);
      const location = new URL(response.headers.get('location') ?? '');
      expect(location.pathname).toBe('/es/login');
      expect(location.searchParams.get('next')).toBe('/es/dashboard');
    });

    it('redirects nested protected paths (/es/dashboard/account)', async () => {
      mockNoSession();
      const response = await updateSession(makeRequest('/es/dashboard/account?tab=security'));

      const location = new URL(response.headers.get('location') ?? '');
      expect(location.pathname).toBe('/es/login');
      expect(location.searchParams.get('next')).toBe('/es/dashboard/account?tab=security');
      expect(location.searchParams.has('tab')).toBe(false);
    });

    it('protects /reset-password — requires a recovery session', async () => {
      mockNoSession();
      const response = await updateSession(makeRequest('/es/reset-password'));
      expect(response.status).toBe(307);
      expect(response.headers.get('location')).toContain('/es/login');
    });

    it('respects the request locale when redirecting (/en/dashboard → /en/login)', async () => {
      mockNoSession();
      const response = await updateSession(makeRequest('/en/dashboard'));
      expect(new URL(response.headers.get('location') ?? '').pathname).toBe('/en/login');
    });

    it('lets /es/login pass through without redirect loop', async () => {
      mockNoSession();
      const response = await updateSession(makeRequest('/es/login'));
      expect(response.headers.get('location')).toBeNull();
    });

    it('lets public marketing pages pass through', async () => {
      mockNoSession();
      const response = await updateSession(makeRequest('/es/pricing'));
      expect(response.headers.get('location')).toBeNull();
    });

    it('does NOT force private,no-store on anonymous requests with no session cookies to refresh', async () => {
      mockNoSession();
      const response = await updateSession(makeRequest('/es/pricing'));
      expect(response.headers.get('cache-control')).toBeNull();
    });
  });

  describe('authenticated requests', () => {
    it('redirects the root to the dashboard', async () => {
      mockSession();
      const response = await updateSession(makeRequest('/es'));
      expect(new URL(response.headers.get('location') ?? '').pathname).toBe('/es/dashboard');
    });

    it('redirects auth-only pages (login/signup) to the dashboard', async () => {
      mockSession();
      for (const path of ['/es/login', '/es/signup', '/es/forgot-password']) {
        const response = await updateSession(makeRequest(path));
        expect(new URL(response.headers.get('location') ?? '').pathname).toBe('/es/dashboard');
      }
    });

    it('drops any next= param when bouncing off auth pages (open-redirect hygiene)', async () => {
      mockSession();
      const response = await updateSession(makeRequest('/es/login?next=//evil.com'));
      const location = new URL(response.headers.get('location') ?? '');
      expect(location.searchParams.get('next')).toBeNull();
    });

    it.each(['/es/login', '/es/signup'])(
      'continues an invitation from %s with a session',
      async (path) => {
        mockSession();
        const next = `/es/auth/accept-invitation?token=${'a'.repeat(64)}`;
        const response = await updateSession(
          makeRequest(`${path}?next=${encodeURIComponent(next)}`),
        );
        const location = new URL(response.headers.get('location') ?? '');
        expect(location.pathname + location.search).toBe(next);
      },
    );

    it('lets protected pages pass and disables CDN caching of the response', async () => {
      mockSession();
      const response = await updateSession(makeRequest('/es/dashboard'));

      expect(response.headers.get('location')).toBeNull();
      expect(response.headers.get('cache-control')).toBe('private, no-store');
    });
  });

  describe('MFA (aal2) enforcement', () => {
    it('blocks a protected route when MFA is enrolled but the session is still aal1', async () => {
      mockMfaPendingSession();
      const response = await updateSession(makeRequest('/es/dashboard'));

      expect(response.status).toBe(307);
      const location = new URL(response.headers.get('location') ?? '');
      expect(location.pathname).toBe('/es/login');
      expect(location.searchParams.get('mfa')).toBe('required');
    });

    it('does NOT bounce an aal1-MFA user off /login (they must finish the challenge)', async () => {
      mockMfaPendingSession();
      const response = await updateSession(makeRequest('/es/login'));
      // No redirect to /dashboard — otherwise /login → /dashboard → /login loops.
      expect(response.headers.get('location')).toBeNull();
    });

    it('lets an aal2 session reach protected routes normally', async () => {
      mockAal2Session();
      const response = await updateSession(makeRequest('/es/dashboard'));
      expect(response.headers.get('location')).toBeNull();
    });

    it('bounces an aal2 user off /login to the dashboard like any authed user', async () => {
      mockAal2Session();
      const response = await updateSession(makeRequest('/es/login'));
      expect(new URL(response.headers.get('location') ?? '').pathname).toBe('/es/dashboard');
    });

    it('does NOT block /reset-password for an aal1-MFA user (recovery runs at aal1)', async () => {
      mockMfaPendingSession();
      const response = await updateSession(makeRequest('/es/reset-password'));
      // Recovery flow must proceed — no bounce to the MFA challenge.
      expect(response.headers.get('location')).toBeNull();
    });

    it('does not enforce aal2 for users without an enrolled factor', async () => {
      // Plain session (no mfa_enrolled) stays at aal1 forever — must pass through.
      mockSession();
      const response = await updateSession(makeRequest('/es/dashboard'));
      expect(response.headers.get('location')).toBeNull();
    });
  });

  describe('onboarding gate', () => {
    it('redirects to /dashboard/onboarding when the claim is false and the flag is on', async () => {
      mockOnboardingSession(false);
      const response = await updateSession(makeRequest('/es/dashboard/projects'));

      expect(response.status).toBe(307);
      expect(new URL(response.headers.get('location') ?? '').pathname).toBe(
        '/es/dashboard/onboarding',
      );
    });

    it('does NOT redirect when already on /dashboard/onboarding (no loop)', async () => {
      mockOnboardingSession(false);
      const response = await updateSession(makeRequest('/es/dashboard/onboarding'));
      expect(response.headers.get('location')).toBeNull();
    });

    it('does NOT redirect when the claim is true', async () => {
      mockOnboardingSession(true);
      const response = await updateSession(makeRequest('/es/dashboard/projects'));
      expect(response.headers.get('location')).toBeNull();
    });

    it('does NOT redirect when the feature flag is off', async () => {
      appConfig.features.onboarding = false;
      mockOnboardingSession(false);
      const response = await updateSession(makeRequest('/es/dashboard/projects'));
      expect(response.headers.get('location')).toBeNull();
    });

    it('does not trap stale tokens missing the claim (undefined)', async () => {
      mockOnboardingSession();
      const response = await updateSession(makeRequest('/es/dashboard/projects'));
      expect(response.headers.get('location')).toBeNull();
    });

    it('sends a fresh login straight to /dashboard/onboarding, not /dashboard (Server Action redirect does not re-run the middleware)', async () => {
      mockOnboardingSession(false);
      const response = await updateSession(makeRequest('/es/login'));
      expect(new URL(response.headers.get('location') ?? '').pathname).toBe(
        '/es/dashboard/onboarding',
      );
    });

    it('sends a fresh login to /dashboard when onboarding is already completed', async () => {
      mockOnboardingSession(true);
      const response = await updateSession(makeRequest('/es/login'));
      expect(new URL(response.headers.get('location') ?? '').pathname).toBe('/es/dashboard');
    });
  });

  describe('stale token handling', () => {
    it('rejects valid JWT claims when the browser opens a dashboard after the Auth session was removed', async () => {
      mockSession();
      mocks.getUser.mockImplementation(async () => {
        mocks.writeCookies?.([
          { name: 'test-session', value: '', options: { path: '/', httpOnly: true } },
        ]);
        return {
          error: Object.assign(new Error('Session missing'), { name: 'AuthSessionMissingError' }),
        };
      });
      const request = new NextRequest('http://localhost:3000/es/dashboard', {
        headers: { 'sec-fetch-mode': 'navigate' },
      });

      const response = await updateSession(request);

      expect(new URL(response.headers.get('location') ?? '').pathname).toBe('/es/login');
      expect(response.cookies.get('test-session')?.value).toBe('');
    });

    it('keeps a valid Auth session and allows normal browser navigation', async () => {
      mockSession();
      mocks.getUser.mockResolvedValue({ error: null });
      const request = new NextRequest('http://localhost:3000/es/dashboard', {
        headers: { 'sec-fetch-mode': 'navigate' },
      });

      const response = await updateSession(request);

      expect(response.status).toBe(200);
      expect(mocks.getUser).toHaveBeenCalledOnce();
      expect(mocks.signOut).not.toHaveBeenCalled();
    });

    it.each(['refresh_token_not_found', 'refresh_token_already_used', 'session_not_found'])(
      'redirects to login and forwards SDK cookie deletions for %s',
      async (code) => {
        mocks.getClaims.mockImplementation(async () => {
          mocks.writeCookies?.([
            { name: 'test-session', value: '', options: { path: '/', httpOnly: true } },
          ]);
          throw Object.assign(new Error('Stale session'), { code });
        });
        const response = await updateSession(makeRequest('/es/dashboard/account?tab=profile'));
        const target = new URL(response.headers.get('location') ?? '');
        expect(target.pathname).toBe('/es/login');
        expect(target.searchParams.get('next')).toBe('/es/dashboard/account?tab=profile');
        expect(response.cookies.get('test-session')?.value).toBe('');
      },
    );

    it('re-throws unexpected auth errors — they must reach Sentry, not be swallowed', async () => {
      mocks.getClaims.mockRejectedValue(new Error('network unreachable'));
      await expect(updateSession(makeRequest('/es/dashboard'))).rejects.toThrow(
        'network unreachable',
      );
    });
  });

  describe('locale extraction fallback', () => {
    it('uses defaultLocale when the path has no recognized locale prefix', async () => {
      mockNoSession();
      const response = await updateSession(makeRequest('/dashboard'));

      expect(response.status).toBe(307);
      const location = new URL(response.headers.get('location') ?? '');
      // Should fall back to 'es' (the mocked defaultLocale)
      expect(location.pathname).toBe('/es/login');
      expect(location.searchParams.get('next')).toBe('/dashboard');
    });

    it('passes through when path has unrecognized locale-like prefix (not matched as protected)', async () => {
      mockNoSession();
      const response = await updateSession(makeRequest('/fr/dashboard'));

      // 'fr' is not in mocked locales → pathWithoutLocale = '/fr/dashboard'
      // which doesn't start with '/dashboard', so it's not protected → pass-through
      expect(response.headers.get('location')).toBeNull();
    });
  });
});
