import { createServerClient, type CookieOptions } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';

import { env } from '@/env';
import { getRecentIdentitySession, verifyLinkIntent } from '@/lib/auth/identity-linking';
import { getIdentityLinkingConfig } from '@/lib/auth/identity-linking-server';
import { safeRedirectPath } from '@/lib/auth/safe-redirect';
import { logger } from '@/lib/logger';
import { createClient } from '@/lib/supabase/server';
import type { Database } from '@/types/database';

async function finishGoogleLink(request: NextRequest, locale: string, intent: string) {
  const destination = new URL(`/${locale}/dashboard/account?tab=security`, env.SITE_URL);
  function redirectStatus(status: 'cancelled' | 'failed' | 'linked') {
    destination.searchParams.set('identityLink', status);
    const response = NextResponse.redirect(destination);
    response.headers.set('Cache-Control', 'private, no-store');
    return response;
  }

  const config = getIdentityLinkingConfig();
  if (!config) return redirectStatus('failed');
  const params = request.nextUrl.searchParams;
  const stagedCookies: Array<{ name: string; value: string; options: CookieOptions }> = [];
  const supabase = createServerClient<Database>(
    env.NEXT_PUBLIC_SUPABASE_URL,
    env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    {
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll: (next) => {
          stagedCookies.push(...next);
        },
      },
    },
  );
  const { data: claimsData } = await supabase.auth.getClaims();
  const original = getRecentIdentitySession(claimsData?.claims);
  if (!original || !verifyLinkIntent(intent, original, config.stateSecret))
    return redirectStatus('failed');

  const code = params.get('code');
  if (params.has('error') || params.has('error_code')) {
    const refusal =
      !code &&
      (params.get('error') === 'access_denied' || params.get('error_code') === 'access_denied');
    return redirectStatus(refusal ? 'cancelled' : 'failed');
  }
  if (!code) return redirectStatus('failed');

  const { data, error } = await supabase.auth.exchangeCodeForSession(code);
  if (
    error ||
    data.user?.id !== original.userId ||
    !data.user.identities?.some(({ provider }) => provider === 'google')
  ) {
    logger.warn(
      { action: 'auth.identity.callback', code: error?.code },
      'Google linking not confirmed',
    );
    return redirectStatus('failed');
  }

  const response = redirectStatus('linked');
  for (const { name, value, options } of stagedCookies) response.cookies.set(name, value, options);
  return response;
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ locale: string }> },
) {
  const { locale } = await params;
  const { searchParams, origin } = new URL(request.url);
  const linkIntent = searchParams.get('linkIntent');
  if (linkIntent !== null) return finishGoogleLink(request, locale, linkIntent);
  const code = searchParams.get('code');
  const next = safeRedirectPath(searchParams.get('next'), locale);

  if (!code) {
    return NextResponse.redirect(`${origin}/${locale}/login?error=missing_code`);
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.exchangeCodeForSession(code);

  if (error) {
    logger.warn({ action: 'auth.callback', code: error.code }, 'Code exchange failed');
    return NextResponse.redirect(`${origin}/${locale}/login?error=exchange_failed`);
  }

  return NextResponse.redirect(`${origin}${next}`);
}
