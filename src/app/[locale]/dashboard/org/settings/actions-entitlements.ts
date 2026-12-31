'use server';

import { getActiveAccountId } from '@/lib/active-account';
import { readEntitlements } from '@/lib/billing/entitlements';
import { withServerAction } from '@/lib/server-action';

import type { Entitlements } from '@/lib/billing/entitlements';

type ActionResult<T> = { data: T | null; error?: string };

/**
 * Entitlements (plan/features/limits) de la cuenta activa, para gatear la UI
 * de org/settings. La fuente de verdad sigue siendo el RPC — esto es solo
 * render: los límites reales se aplican en Postgres.
 */
export const getOrgEntitlements = withServerAction(async function getOrgEntitlements(
  expectedAccountId: string,
): Promise<ActionResult<Entitlements>> {
  const accountId = await getActiveAccountId();
  if (!accountId) return { data: null, error: 'no_active_account' };
  if (accountId !== expectedAccountId) return { data: null, error: 'account_changed' };
  const data = await readEntitlements(accountId);
  if (!data) return { data: null, error: 'billing_entitlements_unavailable' };
  return { data };
});
