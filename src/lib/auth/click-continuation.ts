import { routing } from '@/i18n/routing-config';

import { invitationReturn } from './invitation-return';

type ClickContinuationInput = {
  /** Email OTP type from the link (`signup`, `recovery`, ...). */
  type: string | undefined;
  /** `{{ .RedirectTo }}` forwarded by the Auth email template, if any. */
  redirectTo?: unknown;
  /** Legacy `next` query parameter carried by the link. */
  next?: string;
  /** Locale of the `/auth/click` page that rendered the link. */
  locale: string;
  /** Canonical application origin (`SITE_URL`). */
  siteUrl: string;
};

type ClickContinuation = {
  /** Locale used for `/{locale}/auth/confirm`. */
  locale: string;
  /** Post-verification path, validated again by `/auth/confirm`. */
  next: string | undefined;
};

/**
 * Returns the locale and confirmation URL of a `redirect_to` issued by this app
 * (`{SITE_URL}/{locale}/auth/confirm?...`), or null for anything else.
 */
function appConfirmTarget(
  redirectTo: unknown,
  siteUrl: string,
): { locale: string; url: URL } | null {
  if (typeof redirectTo !== 'string') return null;
  try {
    const url = new URL(redirectTo);
    if (url.origin !== new URL(siteUrl).origin) return null;
    const locale = routing.locales.find((value) => url.pathname === `/${value}/auth/confirm`);
    return locale ? { locale, url } : null;
  } catch {
    return null;
  }
}

/**
 * Resolves where an Auth email link continues after `/auth/click`.
 *
 * Only `redirect_to` values that point at this app's own confirm route are
 * trusted. Recovery always lands on the localized reset-password form, which
 * also repairs links sent with a locale-less `next`.
 */
export function resolveClickContinuation(input: ClickContinuationInput): ClickContinuation {
  const target = appConfirmTarget(input.redirectTo, input.siteUrl);

  if (input.type === 'recovery') {
    const locale = target?.locale ?? input.locale;
    return { locale, next: `/${locale}/reset-password` };
  }

  if (input.type === 'email_change' && target) {
    return { locale: target.locale, next: undefined };
  }

  if ((input.type === 'signup' || input.type === 'magiclink') && target) {
    const next = invitationReturn(target.url.searchParams.get('next'), target.locale);
    return { locale: target.locale, next: next ?? undefined };
  }

  return { locale: input.locale, next: input.next };
}
