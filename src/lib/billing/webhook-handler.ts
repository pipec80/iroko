import { appConfig } from '@/config/app.config';
import { accountLocale } from '@/i18n/to-locale';
import { captureServer } from '@/lib/analytics/server';
import { emailTranslator } from '@/lib/email/translator';
import { logger } from '@/lib/logger';
import { notify } from '@/lib/notifications';
import { createAdminClient } from '@/lib/supabase/admin';
import { captureException, withScope } from '@sentry/nextjs';

import { resolvePlanByExternalPrice } from './catalog';
import { BillingIdentityConflict } from './events';
import type { NormalizedBillingEvent, SubscriptionCreatedEvent } from './events';
import { reduceBillingEvent } from './reducer';
import { getPaymentProvider } from './registry';
import type { WebhookVerificationContext } from './types';
import type {
  AcknowledgedWebhook,
  BillingAnomalyType,
  FinancialAnomalyWebhook,
  WebhookCorrelationFailure,
} from './types';

/**
 * Resolves the account owner's user id for analytics attribution. Webhooks
 * carry no authenticated user, so no capture is emitted when the owner is
 * unavailable.
 */
async function getAccountOwnerId(
  admin: ReturnType<typeof createAdminClient>,
  accountId: string,
): Promise<string | null> {
  const { data, error } = await admin
    .from('accounts_memberships')
    .select('user_id')
    .eq('account_id', accountId)
    .eq('role', 'owner')
    .maybeSingle();
  if (error) {
    logger.error(
      { component: 'billing', action: 'billing.webhook.owner_read_failed', accountId },
      `billing_account_owner_read_failed:${error.code}`,
    );
  }
  return data?.user_id ?? null;
}

/** Runs non-critical activation side effects after the database transition committed. */
async function reportSubscriptionActivated(event: SubscriptionCreatedEvent): Promise<void> {
  if (!isAnalyticsProvider(event.provider)) return;

  let plan: { planSlug: string; planName: string; interval: 'month' | 'year' };
  try {
    plan = await resolvePlanByExternalPrice({
      provider: event.provider,
      externalPriceId: event.externalPriceId,
    });
  } catch (error) {
    logger.error(
      { action: 'billing.webhook.capture', accountId: event.accountId },
      error instanceof Error ? error.message : 'Provider price mapping unavailable after commit',
    );
    return;
  }

  const admin = createAdminClient();
  const ownerId = await getAccountOwnerId(admin, event.accountId);
  if (!ownerId) return;

  try {
    await captureServer({
      event: 'subscription_activated',
      properties: {
        plan_slug: plan.planSlug,
        interval: plan.interval,
        provider: event.provider,
      },
      distinctId: ownerId,
      accountId: event.accountId,
      insertId: event.externalEventId,
    });
  } catch (error) {
    logger.error(
      { action: 'billing.webhook.capture', accountId: event.accountId },
      error instanceof Error ? error.message : 'Unknown error',
    );
  }

  try {
    const { data: owner } = await admin.auth.admin.getUserById(ownerId);
    const t = emailTranslator(accountLocale(owner.user));
    await notify(ownerId, {
      type: 'success',
      title: t('notification.plan_active', { plan: plan.planName }),
      link: appConfig.features.billing ? '/dashboard/billing' : undefined,
      emailDelivery: true,
    });
  } catch (error) {
    logger.error(
      { action: 'billing.webhook.notify', accountId: event.accountId },
      error instanceof Error ? error.message : 'Unknown error',
    );
  }
}

/**
 * Mercado Pago never emits `subscription_created`: a checkout is confirmed by
 * whichever of `subscription_updated` or `invoice_paid` arrives first. The
 * database claim returns the plan exactly once, so renewals stay silent.
 */
async function reportMercadoPagoActivation(externalSubscriptionId: string): Promise<void> {
  try {
    const admin = createAdminClient();
    const { data, error } = await admin.rpc('claim_billing_activation_report', {
      p_provider: 'mercadopago',
      p_external_subscription_id: externalSubscriptionId,
    });
    if (error) throw new Error(`billing_activation_claim_failed:${error.code}`);
    const activation = data?.[0];
    if (!activation) return;

    const ownerId = await getAccountOwnerId(admin, activation.account_id);
    if (!ownerId) return;
    await captureServer({
      event: 'subscription_activated',
      properties: {
        plan_slug: activation.plan_slug,
        interval: activation.plan_interval === 'year' ? 'year' : 'month',
        provider: 'mercadopago',
      },
      distinctId: ownerId,
      accountId: activation.account_id,
      insertId: `subscription_activated:${externalSubscriptionId}`,
    });
  } catch (error) {
    logger.error(
      { component: 'billing', action: 'billing.webhook.capture', externalSubscriptionId },
      error instanceof Error ? error.message : 'Unknown error',
    );
  }
}

function isAnalyticsProvider(
  provider: SubscriptionCreatedEvent['provider'],
): provider is 'mock' | 'stripe' | 'mercadopago' {
  return provider === 'mock' || provider === 'stripe' || provider === 'mercadopago';
}

function captureBillingException(
  error: unknown,
  event: {
    provider: string;
    type: string;
    accountId: string;
    externalEventId: string;
  },
): void {
  withScope((scope) => {
    scope.setTag('billing_provider', event.provider);
    scope.setTag('billing_event_type', event.type);
    scope.setTag('billing_operation', 'webhook_reduce');
    scope.setContext('billing_webhook', {
      account_id: event.accountId,
      external_event_id: event.externalEventId,
    });
    captureException(error);
  });
}

/** Produces safe delivery metadata; raw bodies and signatures must never reach logs. */
function webhookLogContext(
  provider: string,
  context: WebhookVerificationContext | undefined,
): { component: 'billing'; provider: string; webhookId?: string } {
  return {
    component: 'billing',
    provider,
    ...(context?.webhookId ? { webhookId: context.webhookId } : {}),
  };
}

function anomalyTypeForAcknowledgement(event: AcknowledgedWebhook): BillingAnomalyType {
  if (event.observedStatus === 'refunded') return 'refund';
  if (event.observedStatus === 'charged_back') return 'chargeback';
  if (event.observedStatus === 'in_mediation') return 'mediation';
  return 'status_divergence';
}

/** Persists deferred work without retaining the verified provider payload. */
async function persistAcknowledgement(event: AcknowledgedWebhook): Promise<boolean> {
  if (event.reason === 'unsupported_topic' || event.reason === 'unrelated_resource') return true;
  const admin = createAdminClient();
  const result =
    event.reason === 'payment_status_divergence' ?
      await admin.rpc('upsert_billing_financial_anomaly', {
        p_account_id: undefined,
        p_affected_amount: undefined,
        p_anomaly_type: anomalyTypeForAcknowledgement(event),
        p_currency: undefined,
        p_external_resource_id: event.resourceId,
        p_observed_status: event.observedStatus,
        p_original_amount: undefined,
        p_provider: event.provider,
        p_subscription_id: undefined,
      })
    : await admin.rpc('enqueue_billing_recovery_job', {
        p_external_event_id: event.externalEventId,
        p_provider: event.provider,
        p_reason: event.reason,
        p_resource_id: event.resourceId,
        p_resource_type: event.resourceType,
      });
  return !result.error;
}
/** Resolves intent-based references and validates legacy account references. */
async function resolveMercadoPagoAccount(
  event: NormalizedBillingEvent,
): Promise<NormalizedBillingEvent | null> {
  if (event.provider !== 'mercadopago') return event;
  try {
    const admin = createAdminClient();
    const { data, error } = await admin.rpc('resolve_billing_checkout_reference', {
      p_external_reference: event.accountId,
      p_external_subscription_id: event.externalSubscriptionId,
    });
    if (error?.code === 'P4B01') {
      throw new BillingIdentityConflict(`subscription:${event.externalSubscriptionId.trim()}`);
    }
    const accountId = data?.[0]?.account_id;
    if (error || !accountId) return null;
    return { ...event, accountId };
  } catch (error) {
    if (error instanceof BillingIdentityConflict) throw error;
    return null;
  }
}

/** Resolves the exact local subscription required to retain a verified anomaly safely. */
async function resolveMercadoPagoFinancialAnomaly(
  event: FinancialAnomalyWebhook,
): Promise<{ accountId: string; subscriptionId: string } | null> {
  if (!event.accountReference || !event.externalSubscriptionId) return null;
  try {
    const admin = createAdminClient();
    const { data, error } = await admin.rpc('resolve_billing_checkout_reference', {
      p_external_reference: event.accountReference,
      p_external_subscription_id: event.externalSubscriptionId,
    });
    const resolved = data?.[0];
    if (error || !resolved?.account_id || !resolved.subscription_id) return null;
    return { accountId: resolved.account_id, subscriptionId: resolved.subscription_id };
  } catch {
    return null;
  }
}

type FinancialAnomalyPersistenceResult = 'persisted' | 'correlation_failed' | 'persistence_failed';

/** Logs an open claim as an error, because Mercado Pago gives a deadline to answer it. */
function reportClaim(event: FinancialAnomalyWebhook, accountId: string | undefined): void {
  const { externalResourceId, observedStatus } = event.observation;
  if (observedStatus?.startsWith('closed')) return;
  logger.error(
    {
      component: 'billing',
      provider: event.provider,
      action: 'billing.webhook.claim_received',
      claimId: externalResourceId,
      observedStatus,
      accountId,
    },
    'Mercado Pago claim needs an answer',
  );
}

/** Persists normalized adverse payment evidence without entering the access reducer. */
async function persistFinancialAnomaly(
  event: FinancialAnomalyWebhook,
): Promise<FinancialAnomalyPersistenceResult> {
  const resolved = await resolveMercadoPagoFinancialAnomaly(event);
  if (!resolved && event.observation.anomalyType !== 'claim') return 'correlation_failed';
  try {
    const admin = createAdminClient();
    const { error } = await admin.rpc('upsert_billing_financial_anomaly', {
      p_provider: event.provider,
      p_anomaly_type: event.observation.anomalyType,
      p_external_resource_id: event.observation.externalResourceId,
      p_observed_status: event.observation.observedStatus,
      p_account_id: resolved?.accountId,
      p_subscription_id: resolved?.subscriptionId,
      p_original_amount: event.observation.originalAmount,
      p_affected_amount: event.observation.affectedAmount,
      p_currency: event.observation.currency,
    });
    if (error) return 'persistence_failed';
    if (event.observation.anomalyType === 'claim') reportClaim(event, resolved?.accountId);
    return 'persisted';
  } catch {
    return 'persistence_failed';
  }
}

/** Logs a signed correlation failure without persisting its raw provider payload. */
function reportWebhookCorrelationFailure(
  event: WebhookCorrelationFailure,
  logContext: ReturnType<typeof webhookLogContext>,
): void {
  logger.error(
    {
      ...logContext,
      action: 'billing.webhook.correlation_failed',
      eventType: event.type,
      reason: event.reason,
      resourceType: event.resourceType,
    },
    'Billing webhook could not be correlated safely',
  );
}

/** Mercado Pago waits 22 s for a 200/201 before it schedules a redelivery. */
const SLOW_WEBHOOK_WARNING_MS = 15_000;

/**
 * Verifies and reduces a provider webhook. Providers produce the typed event;
 * the reducer owns the only persistence boundary and its idempotency key.
 * Logs the total duration so a handler drifting toward the provider's
 * acknowledgement deadline is visible before redeliveries start.
 */
export async function handleProviderWebhook(
  providerName: string,
  rawBody: string,
  signature: string,
  context?: WebhookVerificationContext,
): Promise<{ status: number; body: object }> {
  const startedAt = Date.now();
  const result = await processProviderWebhook(providerName, rawBody, signature, context);
  const durationMs = Date.now() - startedAt;
  logger[durationMs >= SLOW_WEBHOOK_WARNING_MS ? 'warn' : 'info'](
    {
      ...webhookLogContext(providerName, context),
      action: 'billing.webhook.completed',
      status: result.status,
      durationMs,
    },
    'Billing webhook completed',
  );
  return result;
}

async function processProviderWebhook(
  providerName: string,
  rawBody: string,
  signature: string,
  context?: WebhookVerificationContext,
): Promise<{ status: number; body: object }> {
  let provider: ReturnType<typeof getPaymentProvider>;
  try {
    provider = getPaymentProvider(providerName);
  } catch {
    return { status: 404, body: { error: 'provider_not_configured' } };
  }
  const logContext = webhookLogContext(provider.name, context);
  logger.info({ ...logContext, action: 'billing.webhook.received' }, 'Billing webhook received');
  let event: Awaited<ReturnType<typeof provider.verifyWebhook>>;
  try {
    event = await provider.verifyWebhook(rawBody, signature, context);
  } catch (error) {
    withScope((scope) => {
      scope.setTag('billing_provider', provider.name);
      scope.setTag('billing_operation', 'webhook_verify');
      captureException(error);
    });
    logger.error(
      { ...logContext, action: 'billing.webhook.verify_failed' },
      error instanceof Error ? error.message : 'Provider webhook verification failed',
    );
    return { status: 500, body: { error: 'provider_verification_failed' } };
  }
  if (!event || event.provider !== provider.name) {
    logger.warn({ ...logContext, action: 'billing.webhook.rejected' }, 'Billing webhook rejected');
    return { status: 400, body: { error: 'invalid_signature' } };
  }

  if (event.type === 'webhook_rejected') {
    logger.warn(
      {
        ...logContext,
        action: 'billing.webhook.invalid_resource',
        reason: event.reason,
        resourceType: event.resourceType,
      },
      'Signed billing webhook referenced a resource that could not be processed',
    );
    return { status: 400, body: { error: event.reason } };
  }

  if (event.type === 'webhook_correlation_failed') {
    reportWebhookCorrelationFailure(event, logContext);
    return { status: 500, body: { error: 'billing_correlation_failed' } };
  }

  if (event.type === 'webhook_acknowledged') {
    if (!(await persistAcknowledgement(event))) {
      logger.error(
        { ...logContext, action: 'billing.webhook.persistence_failed', reason: event.reason },
        'Billing webhook durable persistence failed',
      );
      return { status: 500, body: { error: 'billing_recovery_persistence_failed' } };
    }
    if (event.reason === 'payment_status_divergence') {
      logger.warn(
        {
          ...logContext,
          action: 'billing.webhook.divergence',
          reason: event.reason,
        },
        'Billing webhook requires reconciliation',
      );
    } else if (event.reason === 'unsupported_topic') {
      logger.warn(
        {
          ...logContext,
          action: 'billing.webhook.unsupported_topic',
          reason: event.reason,
        },
        'Billing webhook topic is not supported',
      );
    } else {
      logger.info(
        {
          ...logContext,
          action: 'billing.webhook.acknowledged',
          reason: event.reason,
        },
        'Billing webhook acknowledged without a local mutation',
      );
    }
    return { status: 200, body: { result: 'ignored' } };
  }

  if (event.type === 'financial_anomaly_observed') {
    const persisted = await persistFinancialAnomaly(event);
    if (persisted === 'correlation_failed') {
      logger.error(
        {
          ...logContext,
          action: 'billing.webhook.correlation_failed',
          eventType: event.type,
        },
        'Billing webhook could not be correlated safely',
      );
      return { status: 500, body: { error: 'billing_correlation_failed' } };
    }
    if (persisted === 'persistence_failed') {
      logger.error(
        {
          ...logContext,
          action: 'billing.webhook.financial_anomaly_persistence_failed',
          anomalyType: event.observation.anomalyType,
        },
        'Billing financial anomaly persistence failed',
      );
      return { status: 500, body: { error: 'billing_anomaly_persistence_failed' } };
    }
    logger.info(
      {
        ...logContext,
        action: 'billing.webhook.financial_anomaly_observed',
        anomalyType: event.observation.anomalyType,
      },
      'Billing financial anomaly observed',
    );
    return { status: 200, body: { result: 'financial_anomaly_observed' } };
  }

  let result: Awaited<ReturnType<typeof reduceBillingEvent>>;
  try {
    const correlatedEvent = await resolveMercadoPagoAccount(event);
    if (!correlatedEvent) {
      logger.error(
        { ...logContext, action: 'billing.webhook.correlation_failed', eventType: event.type },
        'Billing webhook could not be correlated safely',
      );
      return { status: 500, body: { error: 'billing_correlation_failed' } };
    }
    event = correlatedEvent;
    result = await reduceBillingEvent(event);
  } catch (error) {
    if (error instanceof BillingIdentityConflict) {
      let persisted = false;
      try {
        const { error: anomalyError } = await createAdminClient().rpc(
          'upsert_billing_financial_anomaly',
          {
            p_provider: event.provider,
            p_anomaly_type: 'status_divergence',
            p_external_resource_id: error.resourceId,
            p_observed_status: 'billing_identity_conflict',
          },
        );
        persisted = !anomalyError;
      } catch {
        // A failed write must leave the provider free to retry.
      }
      if (persisted) {
        return { status: 200, body: { result: 'financial_anomaly_observed' } };
      }
      captureBillingException(error, event);
      logger.error(
        { ...logContext, action: 'billing.webhook.identity_conflict_persistence_failed' },
        'Billing identity conflict could not be recorded',
      );
      return { status: 500, body: { error: 'billing_anomaly_persistence_failed' } };
    }
    captureBillingException(error, event);
    logger.error(
      { ...logContext, action: 'billing.webhook.reduce_failed', eventType: event.type },
      error instanceof Error ? error.message : 'Billing reducer failed',
    );
    return { status: 500, body: { error: 'internal_error' } };
  }

  if (result.status === 'applied' && event.type === 'subscription_created') {
    await reportSubscriptionActivated(event);
  }
  if (result.status === 'applied' && event.provider === 'mercadopago') {
    await reportMercadoPagoActivation(event.externalSubscriptionId);
  }

  logger.info(
    {
      ...logContext,
      action: 'billing.webhook.reduced',
      eventType: event.type,
      result: result.status,
    },
    'Billing webhook reduced',
  );

  return { status: 200, body: { result: result.status } };
}
