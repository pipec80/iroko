import { after } from 'next/server';

import { sendWelcomeEmail } from '@/lib/email';
import { logger } from '@/lib/logger';

import type { User } from '@supabase/supabase-js';

/** Schedules welcome delivery after native signup verification has consumed its credential. */
export function scheduleWelcomeEmail(user: User): void {
  if (!user.email) return;
  const { email, id } = user;
  const givenName = user.user_metadata?.given_name;
  after(() =>
    sendWelcomeEmail(email, typeof givenName === 'string' ? givenName : '').catch(() => {
      logger.error({ userId: id, action: 'welcome_email' }, 'Welcome email delivery failed');
    }),
  );
}
