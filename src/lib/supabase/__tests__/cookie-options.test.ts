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
    vi.resetModules();
  });

  it('should mark the session cookie Secure on a Vercel deployment', async () => {
    vi.stubEnv('NEXT_PUBLIC_VERCEL_ENV', 'production');
    const { supabaseCookieOptions } = await import('../cookie-options');

    expect(supabaseCookieOptions.secure).toBe(true);
  });

  it('should omit Secure on local http runs so the browser keeps the cookie', async () => {
    vi.stubEnv('NEXT_PUBLIC_VERCEL_ENV', undefined);
    const { supabaseCookieOptions } = await import('../cookie-options');

    expect(supabaseCookieOptions.secure).toBe(false);
  });

  it('should be passed by every SSR client that writes session cookies', () => {
    for (const file of CLIENT_SITES) {
      expect(readFileSync(file, 'utf8'), file).toContain('cookieOptions: supabaseCookieOptions');
    }
  });
});
