'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { getLocale } from 'next-intl/server';

import { env } from '@/env';
import {
  canUnlinkGoogle,
  getRecentIdentitySession,
  signLinkIntent,
} from '@/lib/auth/identity-linking';
import { getIdentityLinkingConfig } from '@/lib/auth/identity-linking-server';
import { logger } from '@/lib/logger';
import { createClient } from '@/lib/supabase/server';

export type IdentityActionState = {
  status?: 'unavailable' | 'reauthenticate' | 'lastAccess' | 'failed' | 'unlinked';
};

async function getMutationContext() {
  const config = getIdentityLinkingConfig();
  if (!config) return { error: 'unavailable' } as const;
  const supabase = await createClient(config.authFetch);
  const { data } = await supabase.auth.getClaims();
  const session = getRecentIdentitySession(data?.claims);
  if (!session) return { error: 'reauthenticate' } as const;

  const { data: userData } = await supabase.auth.getUser();
  const user = userData.user;
  const identities = user?.identities;
  if (
    !user ||
    user.id !== session.userId ||
    !identities ||
    identities.some(({ provider }) => provider.startsWith('sso:')) ||
    (user.factors?.some(({ status }) => status === 'verified') && data?.claims.aal !== 'aal2')
  )
    return { error: 'reauthenticate' } as const;

  return { config, supabase, session, user, identities };
}

export async function linkGoogleAction(_state: IdentityActionState): Promise<IdentityActionState> {
  const context = await getMutationContext();
  if (context.error) return { status: context.error };
  const { config, session, supabase, identities } = context;
  if (identities.some(({ provider }) => provider === 'google')) return { status: 'failed' };
  const locale = await getLocale();
  const callback = new URL(`/${locale}/auth/callback`, env.SITE_URL);
  callback.searchParams.set('linkIntent', signLinkIntent(session, config.stateSecret));

  const { data, error } = await supabase.auth.linkIdentity({
    provider: 'google',
    options: { redirectTo: callback.toString(), skipBrowserRedirect: true },
  });
  const target = data?.url && URL.canParse(data.url) ? new URL(data.url) : null;
  if (error || target?.origin !== 'https://accounts.google.com') {
    logger.warn(
      { action: 'auth.identity.link', code: error?.code },
      'Google linking failed to start',
    );
    return { status: 'failed' };
  }
  redirect(target.toString() as `https://${string}`);
}

export async function unlinkGoogleAction(
  _state: IdentityActionState,
): Promise<IdentityActionState> {
  const context = await getMutationContext();
  if (context.error) return { status: context.error };
  const { supabase, identities, user } = context;
  const google = identities.find(({ provider }) => provider === 'google');
  if (
    !google ||
    !canUnlinkGoogle(identities, user.email_confirmed_at ? (user.email ?? null) : null)
  )
    return { status: 'lastAccess' };

  const { error } = await supabase.auth.unlinkIdentity(google);
  if (error) {
    logger.warn({ action: 'auth.identity.unlink', code: error.code }, 'Google unlink failed');
    return { status: 'failed' };
  }
  revalidatePath('/[locale]/dashboard/account', 'page');
  return { status: 'unlinked' };
}
