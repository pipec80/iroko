import { logger } from '@/lib/logger';
import { createClient } from '@/lib/supabase/server';

export interface Entitlements {
  planSlug: string;
  features: Record<string, boolean>;
  limits: Record<string, number>;
}

export async function readEntitlements(accountId: string): Promise<Entitlements | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('get_account_entitlements', {
    p_account_id: accountId,
  });
  const row = data?.[0];
  if (error || !row) {
    logger.error(
      { component: 'billing', action: 'billing.entitlements.read_failed', accountId },
      error?.message ?? 'Entitlements returned no plan',
    );
    return null;
  }
  return {
    planSlug: row.plan_slug,
    features: (row.features ?? {}) as Record<string, boolean>,
    limits: (row.limits ?? {}) as Record<string, number>,
  };
}

/** Lee el plan efectivo de la cuenta (con fallback a Free en la DB). */
export async function getEntitlements(accountId: string): Promise<Entitlements> {
  return (await readEntitlements(accountId)) ?? { planSlug: 'free', features: {}, limits: {} };
}

/** True si el plan de la cuenta habilita la feature booleana. */
export async function hasFeature(accountId: string, key: string): Promise<boolean> {
  const { features } = await getEntitlements(accountId);
  return features[key] === true;
}

/**
 * Límite numérico de la cuenta para `key`, o null si el plan no lo limita.
 *
 * @throws si el plan no se puede leer: un fallo nunca equivale a «sin límite»
 */
export async function getLimit(accountId: string, key: string): Promise<number | null> {
  const entitlements = await readEntitlements(accountId);
  if (!entitlements) throw new Error('billing_entitlements_unavailable');
  return typeof entitlements.limits[key] === 'number' ? entitlements.limits[key] : null;
}

/** True si `current` está por debajo del límite (límite ausente = ilimitado). */
export async function withinLimit(
  accountId: string,
  key: string,
  current: number,
): Promise<boolean> {
  const limit = await getLimit(accountId, key);
  return limit === null || current < limit;
}
