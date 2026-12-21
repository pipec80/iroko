import { createServerClient, type CookieOptions } from '@supabase/ssr';
import { cookies, headers } from 'next/headers';

import { env } from '@/env';
import { supabaseCookieOptions } from '@/lib/supabase/cookie-options';
import type { Database } from '@/types/database';

type AuthCookie = { name: string; value: string; options: CookieOptions };

export async function createClient(authFetch?: typeof fetch, stagedCookies?: AuthCookie[]) {
  const [cookieStore, requestHeaders] = await Promise.all([cookies(), headers()]);
  const userAgent = requestHeaders.get('user-agent');

  return createServerClient<Database>(
    env.NEXT_PUBLIC_SUPABASE_URL,
    env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    {
      cookieOptions: supabaseCookieOptions,
      global: {
        ...(authFetch ? { fetch: authFetch } : {}),
        ...(userAgent ? { headers: { 'User-Agent': userAgent } } : {}),
      },
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          if (stagedCookies) {
            stagedCookies.push(...cookiesToSet);
            return;
          }
          try {
            for (const { name, value, options } of cookiesToSet)
              cookieStore.set(name, value, options);
          } catch {
            // Called from a Server Component — cookies are read-only.
            // The proxy (src/proxy.ts) refreshes sessions instead.
          }
        },
      },
    },
  );
}

/** Keeps authentication cookies off the response until the action admits the session. */
export async function createStagedClient() {
  const stagedCookies: AuthCookie[] = [];
  const supabase = await createClient(undefined, stagedCookies);
  return {
    supabase,
    async commitSession() {
      const store = await cookies();
      for (const { name, value, options } of stagedCookies) store.set(name, value, options);
    },
  };
}
