import type { CookieOptionsWithName } from '@supabase/ssr';

import { isHttpsOrigin } from '@/lib/config/site-origin';

// SITE_URL is server-only: the browser reads the scheme of the page it is on.
function isHttpsSite(): boolean {
  return typeof window === 'undefined' ?
      isHttpsOrigin(process.env.SITE_URL)
    : window.location.protocol === 'https:';
}

/**
 * Overrides merged into @supabase/ssr's session cookie defaults (Lote 4, O2-T).
 * The library sets no `Secure` flag, so HTTPS sites add it; http runs
 * (`pnpm dev`, CI E2E) omit it so browsers still store the cookie.
 * `httpOnly` stays false by design: the browser client must read the session.
 */
export const supabaseCookieOptions: CookieOptionsWithName = { secure: isHttpsSite() };
