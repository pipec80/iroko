import { captureMessage, withScope } from '@sentry/nextjs';

import { logger } from '@/lib/logger';
import { createAdminClient } from '@/lib/supabase/admin';

import { getPaymentProvider } from './registry';

const STALLED_MESSAGE = 'Billing checkout authorized by the provider but not confirmed';

interface StalledCheckout {
  intent_id: string;
  account_id: string;
  provider: string;
  external_subscription_id: string;
  created_at: string;
}

export interface StalledCheckoutSummary {
  scanned: number;
  alerted: number;
  abandoned: number;
  failed: number;
  deferred: number;
}

/** One fingerprint for every checkout, so Sentry opens a single issue per outage. */
function reportStalledCheckout(checkout: StalledCheckout): void {
  logger.error(
    {
      component: 'billing',
      action: 'billing.checkout.stalled',
      provider: checkout.provider,
      accountId: checkout.account_id,
      intentId: checkout.intent_id,
      externalSubscriptionId: checkout.external_subscription_id,
      startedAt: checkout.created_at,
    },
    STALLED_MESSAGE,
  );
  withScope((scope) => {
    scope.setFingerprint(['billing-checkout-stalled']);
    scope.setTag('billing_provider', checkout.provider);
    scope.setTag('billing_operation', 'checkout_watch');
    scope.setContext('billing_checkout', {
      intent_id: checkout.intent_id,
      account_id: checkout.account_id,
      external_subscription_id: checkout.external_subscription_id,
      started_at: checkout.created_at,
    });
    captureMessage(STALLED_MESSAGE, 'error');
  });
}

async function isAuthorizedByProvider(checkout: StalledCheckout): Promise<boolean> {
  const provider = getPaymentProvider(checkout.provider);
  const snapshot = await provider.getSubscriptionSnapshot?.(checkout.external_subscription_id);
  if (!snapshot) throw new Error('provider_snapshot_unavailable');
  return snapshot.status === 'active';
}

/**
 * Alerts on checkouts the provider already authorized while Iroko still waits
 * for the webhook. Asking the provider first keeps abandoned payments silent.
 * Read-only: repairing the subscription stays with the reconciliation worker.
 */
export async function alertStalledCheckouts(input: {
  batchSize: number;
  maxDurationMs: number;
}): Promise<StalledCheckoutSummary> {
  const deadline = Date.now() + input.maxDurationMs;
  const { data, error } = await createAdminClient().rpc('get_stalled_billing_checkouts', {
    p_batch_size: input.batchSize,
  });
  if (error) throw new Error(`billing_stalled_checkouts_read_failed:${error.code}`);

  const checkouts: StalledCheckout[] = data ?? [];
  const summary = { scanned: 0, alerted: 0, abandoned: 0, failed: 0, deferred: 0 };
  for (const checkout of checkouts) {
    if (Date.now() >= deadline) break;
    summary.scanned += 1;
    try {
      if (await isAuthorizedByProvider(checkout)) {
        reportStalledCheckout(checkout);
        summary.alerted += 1;
      } else {
        summary.abandoned += 1;
      }
    } catch (checkError) {
      summary.failed += 1;
      logger.warn(
        {
          component: 'billing',
          action: 'billing.checkout.stalled_check_failed',
          provider: checkout.provider,
          intentId: checkout.intent_id,
          reason: checkError instanceof Error ? checkError.message : 'unknown_error',
        },
        'Stalled checkout could not be verified with the provider',
      );
    }
  }
  return { ...summary, deferred: checkouts.length - summary.scanned };
}
