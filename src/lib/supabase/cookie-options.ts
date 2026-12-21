import type { CookieOptionsWithName } from '@supabase/ssr';

/**
 * Overrides merged into @supabase/ssr's session cookie defaults (Lote 4, O2-T).
 * The library sets no `Secure` flag; every Vercel deployment is HTTPS-only, so
 * the session cookie carries it there. Local http runs (`pnpm dev`, CI E2E)
 * have no NEXT_PUBLIC_VERCEL_ENV and omit it so browsers still store the cookie.
 * `httpOnly` stays false by design: the browser client must read the session.
 */
export const supabaseCookieOptions: CookieOptionsWithName = {
  secure: Boolean(process.env.NEXT_PUBLIC_VERCEL_ENV),
};
