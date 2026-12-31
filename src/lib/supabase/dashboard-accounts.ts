import 'server-only';

import { cache } from 'react';

import { createClient } from './server';

/** Share the account list within a single Server Component render. */
export const getDashboardAccounts = cache(async () => {
  const supabase = await createClient();
  return supabase.rpc('get_my_accounts');
});
