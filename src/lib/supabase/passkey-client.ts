'use client';

import { createBrowserClient } from '@supabase/ssr';
import type { SupabaseClient } from '@supabase/supabase-js';

import { env } from '@/env';
import type { Database } from '@/types/database';

let passkeyClient: SupabaseClient<Database> | undefined;

/** Opts in only the client that creates browser credentials, keeping SSR cookie storage. */
export function getPasskeyClient() {
  passkeyClient ??= createBrowserClient<Database>(
    env.NEXT_PUBLIC_SUPABASE_URL,
    env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    { isSingleton: false, auth: { experimental: { passkey: true } } },
  );
  return passkeyClient;
}
