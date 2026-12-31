import 'server-only';

import { isAuthApiError, isAuthSessionMissingError } from '@supabase/supabase-js';
import type { SupabaseClient } from '@supabase/supabase-js';

import { logger } from '@/lib/logger';
import type { Database } from '@/types/database';

export const ACCOUNT_SESSION_RECOVERY_PATH = '/auth/refresh-account';

type AccountSessionStatus = 'ready' | 'sign_in' | 'retry';
const endedSessionCodes = new Set([
  'refresh_token_not_found',
  'refresh_token_already_used',
  'session_not_found',
  'session_expired',
  'user_not_found',
]);

function isEndedSession(error: unknown): boolean {
  return (
    isAuthSessionMissingError(error) ||
    (isAuthApiError(error) && error.code !== undefined && endedSessionCodes.has(error.code))
  );
}

/** A committed account change and a renewed session are separate outcomes. */
export async function refreshAccountSession(
  auth: Pick<SupabaseClient<Database>['auth'], 'refreshSession'>,
): Promise<AccountSessionStatus> {
  try {
    const { data, error } = await auth.refreshSession();
    if (!error) return data.session ? 'ready' : 'sign_in';
    if (isEndedSession(error)) return 'sign_in';
    logger.warn(
      { action: 'account.session_refresh', code: error.code },
      'Account session refresh failed',
    );
  } catch (error) {
    if (isEndedSession(error)) return 'sign_in';
    logger.warn({ action: 'account.session_refresh' }, 'Account session refresh unavailable');
  }
  return 'retry';
}
