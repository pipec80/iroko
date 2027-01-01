import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';

import { env } from '@/env';
import { toLocale } from '@/i18n/to-locale';
import { supabaseCookieOptions } from '@/lib/supabase/cookie-options';
import { emailOtpEnabled } from '@/lib/auth/email-otp-context';
import { invitationReturn } from '@/lib/auth/invitation-return';
import { safeRedirectPath } from '@/lib/auth/safe-redirect';
import { scheduleWelcomeEmail } from '@/lib/auth/welcome-email';
import { logger } from '@/lib/logger';
import type { Database } from '@/types/database';

import type { EmailOtpType } from '@supabase/supabase-js';

const VALID_TYPES: readonly EmailOtpType[] = [
  'signup',
  'magiclink',
  'email',
  'recovery',
  'invite',
  'email_change',
] as const;

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ locale: string }> },
) {
  const { locale } = await params;
  const { searchParams } = new URL(request.url);

  const tokenHash = searchParams.get('token_hash');
  const type = searchParams.get('type') as EmailOtpType | null;
  const next =
    type === 'recovery' ?
      `/${locale}/reset-password`
    : safeRedirectPath(searchParams.get('next'), locale);

  if (!tokenHash || !type || !VALID_TYPES.includes(type)) {
    return NextResponse.redirect(`${env.SITE_URL}/${locale}/login?error=confirmation_failed`);
  }

  if (type === 'magiclink' && env.AUTH_MAGIC_LINK_ENABLED === 'false') {
    return NextResponse.redirect(`${env.SITE_URL}/${locale}/login?error=confirmation_failed`, {
      headers: { 'Cache-Control': 'private, no-store' },
    });
  }

  if ((type === 'signup' || type === 'email') && emailOtpEnabled()) {
    const destination = new URL(`/${locale}/login`, env.SITE_URL);
    destination.searchParams.set('error', 'signup_code_required');
    const invitation = invitationReturn(next, locale);
    if (invitation) destination.searchParams.set('next', invitation);
    const response = NextResponse.redirect(destination);
    response.headers.set('Cache-Control', 'private, no-store');
    return response;
  }

  const response = NextResponse.redirect(`${env.SITE_URL}${next}`);

  const supabase = createServerClient<Database>(
    env.NEXT_PUBLIC_SUPABASE_URL,
    env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    {
      cookieOptions: supabaseCookieOptions,
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll: (cookiesToSet) => {
          for (const { name, value, options } of cookiesToSet) {
            response.cookies.set(name, value, options);
          }
        },
      },
    },
  );

  const { data, error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type });

  if (error) {
    logger.warn(
      { action: 'auth.confirm', type, code: error.code, message: error.message },
      'OTP verify failed',
    );
    return NextResponse.redirect(`${env.SITE_URL}/${locale}/login?error=confirmation_failed`);
  }

  if (type === 'email_change') {
    // The first secure-email-change confirmation succeeds without a new session.
    const profile = new URL(`/${locale}/dashboard/account`, env.SITE_URL);
    profile.searchParams.set('tab', 'security');
    profile.searchParams.set('emailChange', data.session ? 'complete' : 'pending');
    response.headers.set('Location', profile.toString());
    response.headers.set('Cache-Control', 'private, no-store');
    return response;
  }

  if (type === 'signup' && data.user)
    await scheduleWelcomeEmail(supabase, data.user, toLocale(locale));

  return response;
}
