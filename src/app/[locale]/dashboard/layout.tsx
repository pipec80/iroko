import { NextIntlClientProvider } from 'next-intl';
import { getMessages, setRequestLocale } from 'next-intl/server';
import { headers } from 'next/headers';
import { after } from 'next/server';

import { DashboardLayout } from '@/components/layout/dashboard-layout';
import { ImpersonationBanner } from '@/components/layout/impersonation-banner';
import { redirect } from '@/i18n/routing';
import { readVercelGeo, recordSessionLocation } from '@/lib/auth/session-location';
import { createClient } from '@/lib/supabase/server';
import { IdentityScopeProvider } from '@/components/providers/query-provider';
import { DocumentDraftProvider } from '@/components/providers/document-draft-provider';

export default async function DashboardRouteLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);

  // Defense in depth: proxy.ts already redirects unauthenticated users,
  // but a missing session here means the claims call returned nothing
  // (e.g. token revoked server-side). Always re-check in Server Components.
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const claims = data?.claims;
  if (!claims) {
    return redirect({ href: '/login', locale });
  }

  const impersonatedBy = claims.app_metadata?.impersonated_by as string | undefined;

  // Approximate city for Mi cuenta → Sesiones; no-op outside Vercel. Skipped
  // while impersonating so the operator's location never lands on the user.
  // Request data is read now: after() runs once the response is sent and
  // Server Components cannot call headers() inside it.
  const geo = impersonatedBy ? null : readVercelGeo(await headers());
  if (geo) after(() => recordSessionLocation(supabase, geo));

  const expiresAt = claims.app_metadata?.impersonation_expires_at as string | undefined;

  let banner: React.ReactNode = null;
  if (impersonatedBy && expiresAt) {
    const { data: userData } = await supabase.auth.getUser();
    const targetName =
      (userData.user?.user_metadata?.given_name as string | undefined) ??
      userData.user?.email ??
      '';
    banner = (
      <ImpersonationBanner
        targetName={targetName}
        targetEmail={userData.user?.email ?? ''}
        expiresAt={expiresAt}
      />
    );
  }

  const userId = claims.sub;
  const accountId = (claims.app_metadata?.account_id as string | undefined) ?? null;
  const scope = { userId, accountId: accountId ?? '', impersonatedBy: impersonatedBy ?? null };
  const messages = await getMessages();
  return (
    <NextIntlClientProvider messages={messages}>
      <IdentityScopeProvider scope={scope}>
        <DocumentDraftProvider
          key={`${userId}:${accountId ?? ''}:${impersonatedBy ?? ''}`}
          userId={userId}
          accountId={accountId}>
          <DashboardLayout impersonationBanner={banner}>{children}</DashboardLayout>
        </DocumentDraftProvider>
      </IdentityScopeProvider>
    </NextIntlClientProvider>
  );
}
