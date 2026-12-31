'use server';

import { getLocale } from 'next-intl/server';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';

import { env } from '@/env';
import { ACCOUNT_SESSION_RECOVERY_PATH, refreshAccountSession } from '@/lib/auth/account-session';
import { getSupabaseAuthCookieNames } from '@/lib/impersonation-cookie';
import { createClient } from '@/lib/supabase/server';

/** Renew the current cookie session. The original account operation has already committed. */
export async function retryAccountSession(): Promise<void> {
  const locale = await getLocale();
  const supabase = await createClient();
  const status = await refreshAccountSession(supabase.auth);

  if (status === 'ready') redirect(`/${locale}/dashboard`);
  if (status === 'sign_in') {
    const cookieStore = await cookies();
    const names = cookieStore.getAll().map(({ name }) => name);
    for (const name of getSupabaseAuthCookieNames(names, env.NEXT_PUBLIC_SUPABASE_URL)) {
      cookieStore.delete(name);
    }
    redirect(`/${locale}/login`);
  }
  redirect(`/${locale}${ACCOUNT_SESSION_RECOVERY_PATH}?retry=failed`);
}
