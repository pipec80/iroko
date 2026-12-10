'use server';

import { redirect } from 'next/navigation';
import { getLocale } from 'next-intl/server';

import { appConfig } from '@/config/app.config';
import { env } from '@/env';
import { samlInvitation } from '@/lib/auth/saml-entry';
import { logger } from '@/lib/logger';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';

export async function startSamlSignIn(fields: FormData): Promise<void> {
  const locale = await getLocale();
  const failed = `/${locale}/sso?error=unavailable` as `/${string}`;
  if (!appConfig.features.saml) redirect(failed);

  const raw = fields.get('organization');
  const slug = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (!/^[a-z0-9][a-z0-9-]{0,79}$/.test(slug)) redirect(failed);

  const { data: providerId, error: lookupError } = await createAdminClient().rpc(
    'saml_provider_for_organization',
    { p_slug: slug },
  );
  if (!providerId || lookupError) redirect(failed);

  const callback = new URL(`/${locale}/auth/callback`, env.SITE_URL);
  callback.searchParams.set('samlProvider', providerId);
  const invitation = samlInvitation(fields.get('next'), locale);
  if (invitation) callback.searchParams.set('next', invitation.path);

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithSSO({
    providerId,
    options: { redirectTo: callback.toString(), skipBrowserRedirect: true },
  });
  const destination = data?.url && URL.canParse(data.url) ? new URL(data.url) : null;
  const labOrigin =
    env.LOCAL_VALIDATION === 'true' &&
    destination?.protocol === 'http:' &&
    ['localhost', '127.0.0.1', '[::1]'].includes(destination.hostname);
  if (
    error ||
    !destination ||
    destination.username ||
    destination.password ||
    (destination.protocol !== 'https:' && !labOrigin)
  ) {
    logger.warn({ action: 'auth.saml.start', code: error?.code }, 'SAML start failed');
    redirect(failed);
  }

  redirect(destination.toString() as `http${'' | 's'}://${string}`);
}
