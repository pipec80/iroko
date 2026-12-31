import 'server-only';

import { headers } from 'next/headers';

import { env } from '@/env';
import { isUnhostedLoopbackEnvironment } from '@/lib/local-validation';
import { logger } from '@/lib/logger';
import { resolveTrustedClientIp } from '@/lib/request-client-ip';
import { createAdminClient } from '@/lib/supabase/admin';

/** Reserves contact quota before the separate email operation. */
export async function admitContactSubmission(): Promise<'allowed' | 'limited' | 'unavailable'> {
  try {
    const hostedIp = resolveTrustedClientIp(await headers());
    const localDevelopment =
      process.env.NODE_ENV === 'development' &&
      isUnhostedLoopbackEnvironment({ ...process.env, ...env });
    const ip = hostedIp ?? (localDevelopment ? '127.0.0.1' : null);
    if (!ip) return 'unavailable';

    const { data, error } = await createAdminClient().rpc('admit_contact_submission', {
      p_client_ip: ip,
    });
    if (!error && typeof data === 'boolean') return data ? 'allowed' : 'limited';

    logger.warn({ action: 'contact.admission', code: error?.code }, 'Contact quota unavailable');
  } catch {
    logger.warn({ action: 'contact.admission' }, 'Contact quota unavailable');
  }
  return 'unavailable';
}
