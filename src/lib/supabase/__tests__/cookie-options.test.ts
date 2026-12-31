// @vitest-environment node
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';

const CLIENT_SITES = [
  'src/app/[locale]/auth/accept-invitation/route.ts',
  'src/app/[locale]/auth/callback/route.ts',
  'src/app/[locale]/auth/confirm/route.ts',
  'src/lib/supabase/client.ts',
  'src/lib/supabase/middleware.ts',
  'src/lib/supabase/passkey-client.ts',
  'src/lib/supabase/server.ts',
];

describe('supabaseCookieOptions (Lote 4)', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it.each([
    ['https://www.example.com', true],
    ['http://localhost:3000', false],
    [undefined, false],
  ])('should follow the SITE_URL scheme on the server: %s', async (siteUrl, secure) => {
    vi.stubEnv('SITE_URL', siteUrl);
    vi.stubEnv('NEXT_PUBLIC_VERCEL_ENV', undefined);
    const { supabaseCookieOptions } = await import('../cookie-options');

    expect(supabaseCookieOptions.secure).toBe(secure);
  });

  it.each([
    ['https:', true],
    ['http:', false],
  ])('should follow the page scheme in the browser: %s', async (protocol, secure) => {
    // SITE_URL is server-only, so the browser bundle never sees it.
    vi.stubEnv('SITE_URL', undefined);
    vi.stubGlobal('window', { location: { protocol } });
    const { supabaseCookieOptions } = await import('../cookie-options');

    expect(supabaseCookieOptions.secure).toBe(secure);
  });

  it('should be passed by every SSR client that writes session cookies', () => {
    for (const file of CLIENT_SITES) {
      expect(readFileSync(file, 'utf8'), file).toContain('cookieOptions: supabaseCookieOptions');
    }
  });
});
