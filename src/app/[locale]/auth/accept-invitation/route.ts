import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';

import { env } from '@/env';
import { supabaseCookieOptions } from '@/lib/supabase/cookie-options';
import { captureServer } from '@/lib/analytics/server';
import { ACCOUNT_SESSION_RECOVERY_PATH, refreshAccountSession } from '@/lib/auth/account-session';
import { logger } from '@/lib/logger';
import { notify } from '@/lib/notifications';
import { invitationReturn } from '@/lib/auth/invitation-return';
import type { Database } from '@/types/database';

/**
 * Redirige a `url` conservando las cookies que el cliente Supabase haya escrito
 * sobre `carrier`.
 *
 * getUser() refresca el access token por su cuenta cuando está vencido, y con
 * enable_refresh_token_rotation (supabase/config.toml) ese refresh invalida el
 * token anterior en el servidor. Devolver un NextResponse nuevo descartaría las
 * cookies nuevas y dejaría al navegador con un refresh token ya muerto: la
 * sesión se rompería en las demás pestañas, sin ninguna pista de que la causa
 * fue abrir un link de invitación vencido. El caso no es raro — las
 * invitaciones se abren días después, con el access token siempre expirado.
 */
function redirectPreservingSession(carrier: NextResponse, url: string): NextResponse {
  const redirect = NextResponse.redirect(url);
  redirect.headers.set('Cache-Control', 'private, no-store');
  for (const cookie of carrier.cookies.getAll()) {
    redirect.cookies.set(cookie);
  }
  return redirect;
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ locale: string }> },
) {
  const { locale } = await params;
  const { searchParams } = new URL(request.url);
  const token = searchParams.get('token');

  if (!token) {
    return NextResponse.redirect(`${env.SITE_URL}/${locale}/login?error=invalid_invitation`);
  }

  // La respuesta se crea antes del cliente para que refreshSession() escriba
  // las cookies de sesión nuevas directamente sobre ella — mismo patrón que
  // auth/confirm/route.ts. Con el cliente de @/lib/supabase/server las cookies
  // se escriben vía next/headers y no viajarían en este redirect.
  const response = NextResponse.redirect(`${env.SITE_URL}/${locale}/dashboard`);
  response.headers.set('Cache-Control', 'private, no-store');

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

  const {
    data: { user },
  } = await supabase.auth.getUser();

  // Offer both entry paths without looking up the recipient's identity.
  if (!user) {
    const next = invitationReturn(`/${locale}/auth/accept-invitation?token=${token}`, locale);
    if (!next) {
      return redirectPreservingSession(
        response,
        `${env.SITE_URL}/${locale}/login?error=invalid_invitation`,
      );
    }
    const destination = new URL(`/${locale}/auth/invitation`, env.SITE_URL);
    destination.searchParams.set('entry', '1');
    destination.searchParams.set('next', next);
    return redirectPreservingSession(response, destination.toString());
  }

  const { data, error } = await supabase.rpc('accept_invitation', { p_token: token }).single();

  if (error) {
    logger.warn(
      { userId: user.id, action: 'accept_invitation', code: error.code },
      'Invitation refused',
    );
    const retry = invitationReturn(`/${locale}/auth/accept-invitation?token=${token}`, locale);
    if (retry && error.message === 'mfa_required') {
      const destination = new URL(`/${locale}/login`, env.SITE_URL);
      destination.searchParams.set('mfa', 'required');
      destination.searchParams.set('next', retry);
      return redirectPreservingSession(response, destination.toString());
    }
    if (retry) {
      const destination = new URL(`/${locale}/auth/invitation`, env.SITE_URL);
      if (error.message === 'seat_limit_reached') {
        destination.searchParams.set('reason', 'capacity');
      }
      destination.searchParams.set('next', retry);
      return redirectPreservingSession(response, destination.toString());
    }
    return redirectPreservingSession(
      response,
      `${env.SITE_URL}/${locale}/login?error=invitation_invalid`,
    );
  }

  const session = await refreshAccountSession(supabase.auth);

  logger.info({ userId: user.id, action: 'accept_invitation' }, 'Invitation accepted');
  try {
    await captureServer({ event: 'invitation_accepted', properties: {}, distinctId: user.id });
  } catch {
    logger.warn(
      { userId: user.id, action: 'accept_invitation.analytics' },
      'Invitation analytics failed',
    );
  }

  if (data.invited_by) {
    await notify(data.invited_by, {
      type: 'success',
      title: `${user.email} aceptó tu invitación`,
      link: `/${locale}/dashboard/members`,
    }).catch((err: unknown) => {
      logger.error(
        { action: 'accept_invitation.notify', inviterId: data.invited_by },
        err instanceof Error ? err.message : 'Unknown error',
      );
    });
  }

  return session === 'ready' ? response : (
      redirectPreservingSession(
        response,
        `${env.SITE_URL}/${locale}${ACCOUNT_SESSION_RECOVERY_PATH}`,
      )
    );
}
