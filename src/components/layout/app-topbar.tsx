import { getLocale } from 'next-intl/server';

import { createClient } from '@/lib/supabase/server';
import { getDashboardAccounts } from '@/lib/supabase/dashboard-accounts';
import { storageUrl } from '@/lib/storage';

import { AppTopbarClient, type TopbarUser } from './app-topbar-client';
import type { OrgAccount } from './app-sidebar-client';

function buildDisplayName(
  profile: {
    display_name: string | null;
    given_name: string | null;
    family_name: string | null;
  } | null,
  fallbackEmail: string,
): string {
  if (profile?.display_name) return profile.display_name;
  const composed = [profile?.given_name, profile?.family_name].filter(Boolean).join(' ').trim();
  if (composed) return composed;
  return fallbackEmail.split('@')[0] ?? fallbackEmail;
}

export async function AppTopbar() {
  const locale = await getLocale();
  const supabase = await createClient();
  const { data: claimsData } = await supabase.auth.getClaims();
  const userId = claimsData?.claims.sub;
  const email = (claimsData?.claims.email as string | undefined) ?? '';

  let user: TopbarUser = {
    id: userId ?? '',
    displayName: email.split('@')[0] ?? 'User',
    email,
    avatarUrl: null,
  };

  if (userId) {
    const { data: profile } = await supabase
      .from('profiles')
      .select('display_name, given_name, family_name, avatar_url')
      .eq('id', userId)
      .maybeSingle();

    user = {
      id: userId,
      displayName: buildDisplayName(profile, email),
      email,
      avatarUrl: storageUrl(profile?.avatar_url),
    };
  }

  const { data: accounts } = await getDashboardAccounts();
  const metadata = claimsData?.claims.app_metadata;
  const activeAccountId = (metadata?.account_id as string | undefined) ?? null;
  const orgs: OrgAccount[] = (accounts ?? [])
    .filter(
      (account) =>
        metadata?.organization_entry_state !== 'ready' ||
        account.type !== 'personal' ||
        account.account_id === activeAccountId,
    )
    .map((a) => ({
      account_id: a.account_id,
      name: a.name,
      slug: a.slug,
      role: a.role,
      type: a.type,
      logo_url: a.logo_url,
    }));

  return (
    <AppTopbarClient user={user} locale={locale} orgs={orgs} activeAccountId={activeAccountId} />
  );
}
