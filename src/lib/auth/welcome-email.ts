import { after } from 'next/server';

import type { AppLocale } from '@/config/app.config';
import { emailEnabled, sendWelcomeEmail } from '@/lib/email';
import { logger } from '@/lib/logger';
import type { Database } from '@/types/database';

import type { SupabaseClient, User } from '@supabase/supabase-js';

/**
 * Schedules the welcome email once per effective account creation (O2T-19).
 *
 * The database claim (`claim_welcome_email`) is the idempotency gate: it is
 * true only the first time for an account, whatever the provider, so recurring
 * logins, retried callbacks and parallel requests never send twice. Never
 * throws — a failed claim or delivery must not block authentication.
 *
 * @param supabase - Client already carrying the new user's session
 * @param locale - Language of the page. Google sign-ups carry only the default one, so the first entry saves it.
 */
export async function scheduleWelcomeEmail(
  supabase: SupabaseClient<Database>,
  user: User,
  locale: AppLocale,
): Promise<void> {
  if (!user.email) return;
  const { email, id } = user;

  const { data: claimed, error } = await supabase.rpc('claim_welcome_email');
  // Expected while the second factor is pending; new accounts claim before enrolling one.
  if (error?.message === 'mfa_required') return;
  if (error) {
    logger.error({ userId: id, action: 'welcome_email', code: error.code }, 'Welcome claim failed');
    return;
  }
  if (!claimed) return;

  if (user.user_metadata?.app_locale !== locale) {
    const { error: saveError } = await supabase.rpc('update_my_profile', { p_locale: locale });
    if (saveError)
      logger.error(
        { userId: id, action: 'welcome_email', code: saveError.code },
        'Account language not saved',
      );
  }

  // Claimed even with email off, so turning it on later does not greet old accounts.
  if (!emailEnabled()) return;

  const givenName = user.user_metadata?.given_name;
  after(() =>
    sendWelcomeEmail(email, typeof givenName === 'string' ? givenName : '', locale).catch(() => {
      logger.error({ userId: id, action: 'welcome_email' }, 'Welcome email delivery failed');
    }),
  );
}
