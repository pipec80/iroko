import { createServerClient, type CookieOptions } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';

import { appConfig } from '@/config/app.config';
import { env } from '@/env';
import { toLocale } from '@/i18n/to-locale';
import { publicOrigin } from '@/lib/config/public-origin';
import { supabaseCookieOptions } from '@/lib/supabase/cookie-options';
import { getRecentIdentitySession, verifyLinkIntent } from '@/lib/auth/identity-linking';
import { getIdentityLinkingConfig } from '@/lib/auth/identity-linking-server';
import { hasSamlProvider, isSamlProvider, samlInvitation } from '@/lib/auth/saml-entry';
import { safeRedirectPath } from '@/lib/auth/safe-redirect';
import { scheduleWelcomeEmail } from '@/lib/auth/welcome-email';
import { logger } from '@/lib/logger';
import type { Database } from '@/types/database';

/** Keep the exchanged cookies off the response until the callback admits the user. */
function createCallbackClient(request: NextRequest) {
  const stagedCookies: Array<{ name: string; value: string; options: CookieOptions }> = [];
  const supabase = createServerClient<Database>(
    env.NEXT_PUBLIC_SUPABASE_URL,
    env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    {
      cookieOptions: supabaseCookieOptions,
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll: (next) => {
          stagedCookies.push(...next);
        },
      },
    },
  );
  return {
    supabase,
    withSession(response: NextResponse) {
      response.headers.set('Cache-Control', 'private, no-store');
      for (const { name, value, options } of stagedCookies)
        response.cookies.set(name, value, options);
      return response;
    },
  };
}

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
  const { supabase, withSession } = createCallbackClient(request);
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

  return withSession(redirectStatus('linked'));
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ locale: string }> },
) {
  const { locale } = await params;
  const { searchParams } = new URL(request.url);
  const origin = publicOrigin(request);
  const linkIntent = searchParams.get('linkIntent');
  if (linkIntent !== null) return finishGoogleLink(request, locale, linkIntent);
  const samlProvider = searchParams.get('samlProvider');
  const samlDenied = () => {
    const response = NextResponse.redirect(
      new URL(`/${locale}/login?error=saml_admission_required`, env.SITE_URL),
    );
    response.headers.set('Cache-Control', 'private, no-store');
    return response;
  };
  const code = searchParams.get('code');
  const next = safeRedirectPath(searchParams.get('next'), locale);
  if (samlProvider !== null && (!appConfig.features.saml || !code)) return samlDenied();

  if (!code) {
    return NextResponse.redirect(`${origin}/${locale}/login?error=missing_code`);
  }

  const { supabase, withSession } = createCallbackClient(request);
  const { data, error } = await supabase.auth.exchangeCodeForSession(code);

  if (error) {
    logger.warn({ action: 'auth.callback', code: error.code }, 'Code exchange failed');
    if (samlProvider !== null) return samlDenied();
    return NextResponse.redirect(`${origin}/${locale}/login?error=exchange_failed`);
  }

  const providerIdentity = data.user?.identities?.find(({ provider }) => isSamlProvider(provider));
  if (samlProvider !== null || providerIdentity || hasSamlProvider(data.user?.app_metadata)) {
    if (
      !appConfig.features.saml ||
      !samlProvider ||
      providerIdentity?.provider !== `sso:${samlProvider}`
    )
      return samlDenied();

    const invitation = samlInvitation(next, locale);
    const admission = await supabase
      .rpc('saml_admission_status', { p_invitation_token: invitation?.token ?? '' })
      .then(
        (result) => result,
        () => null,
      );
    if (
      !admission ||
      admission.error ||
      (admission.data !== 'member' && !(admission.data === 'invited' && invitation))
    )
      return samlDenied();

    const destination = new URL(invitation?.path ?? `/${locale}/dashboard`, env.SITE_URL);
    if (data.user) await scheduleWelcomeEmail(supabase, data.user, toLocale(locale));
    return withSession(NextResponse.redirect(destination));
  }

  // First OAuth sign-in creates the account; the DB claim keeps later logins silent (O2T-19).
  if (data.user) await scheduleWelcomeEmail(supabase, data.user, toLocale(locale));
  return withSession(NextResponse.redirect(`${origin}${next}`));
}
