import { requireAccountRole } from '@/lib/active-account';
import { logger } from '@/lib/logger';
import { BILLING_MUTATION_ROLES } from '@/lib/permissions';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';

import { assertProviderCapability } from './capabilities';
import { getProviderPrice } from './catalog';
import { reduceBillingEvent } from './reducer';
import { getPaymentProvider } from './registry';
import type {
  CancellationTiming,
  CheckoutStartResult,
  PaymentProvider,
  PlanInterval,
  ProviderName,
  SubscriptionSnapshot,
} from './types';

const BLOCKING_PAID_STATUSES = new Set(['trialing', 'active', 'past_due', 'paused']);

interface StartBillingCheckoutInput {
  accountId: string;
  customerEmail: string;
  planSlug: string;
  interval: PlanInterval;
  provider?: ProviderName;
  successUrl: string;
  cancelUrl: string;
}

interface CancelBillingSubscriptionInput {
  accountId: string;
  timing: CancellationTiming;
}

interface CheckoutReservationRow {
  action: 'create' | 'resume' | 'processing' | 'needs_review' | 'replace';
  intent_id: string;
  url: string | null;
  external_subscription_id: string | null;
}

function isDeterministicMercadoPagoRejection(error: unknown): boolean {
  const message = error instanceof Error ? error.message : '';
  return /^mercadopago_(?:post|put)_failed_4\d\d(?:[:_]|$)/.test(message);
}

/** Logs before persisting, so the cause survives even if the state write fails. */
async function markCheckoutFailure(input: {
  accountId: string;
  intentId: string;
  failureCode: string;
  outcomeUnknown: boolean;
  reason: string;
}): Promise<void> {
  const logFields = {
    component: 'billing',
    provider: 'mercadopago',
    accountId: input.accountId,
    intentId: input.intentId,
    failureCode: input.failureCode,
    reason: input.reason,
  };
  if (input.outcomeUnknown) {
    logger.error(
      { ...logFields, action: 'billing.checkout.outcome_unknown' },
      'Billing checkout outcome is unknown',
    );
  } else {
    logger.warn(
      { ...logFields, action: 'billing.checkout.rejected' },
      'Billing checkout rejected by the provider',
    );
  }

  const admin = createAdminClient();
  const { error } = await admin.rpc('mark_billing_checkout_failed', {
    p_intent_id: input.intentId,
    p_failure_code: input.failureCode,
    p_outcome_unknown: input.outcomeUnknown,
  });
  if (error) throw new Error(`billing_checkout_failure_state_failed:${error.code ?? 'unknown'}`);
}

async function reserveCheckout(accountId: string, planId: string): Promise<CheckoutReservationRow> {
  const { data, error } = await createAdminClient().rpc('reserve_billing_checkout', {
    p_account_id: accountId,
    p_plan_id: planId,
    p_provider: 'mercadopago',
  });
  if (error?.message === 'active_paid_subscription_exists') {
    throw new Error('active_paid_subscription_exists');
  }
  if (error) throw new Error(`billing_checkout_reservation_failed:${error.code ?? 'unknown'}`);

  const reservation = data?.[0] as CheckoutReservationRow | undefined;
  if (!reservation?.intent_id) throw new Error('billing_checkout_reservation_invalid');
  return reservation;
}

/** Saves a cancellation the provider already confirmed, without waiting for its notice. */
async function recordCancellation(input: {
  accountId: string;
  provider: ProviderName;
  externalSubscriptionId: string;
}): Promise<void> {
  await reduceBillingEvent({
    ...input,
    type: 'subscription_canceled',
    externalEventId: `iroko:canceled:${input.externalSubscriptionId}`,
    canceledAt: new Date().toISOString(),
    raw: { source: 'iroko' },
  });
}

/** Reads the real state of an open checkout; only a resumable one tolerates a failed read. */
async function readOpenCheckout(
  provider: PaymentProvider,
  reservation: CheckoutReservationRow,
  externalSubscriptionId: string,
): Promise<SubscriptionSnapshot | null> {
  if (!provider.getSubscriptionSnapshot) return null;
  try {
    return await provider.getSubscriptionSnapshot(externalSubscriptionId);
  } catch (error) {
    if (reservation.action !== 'resume') throw error;
    logger.warn(
      {
        component: 'billing',
        action: 'billing.checkout.snapshot_failed',
        provider: provider.name,
        intentId: reservation.intent_id,
        reason: error instanceof Error ? error.message : 'unknown_error',
      },
      'Open billing checkout could not be verified',
    );
    return null;
  }
}

/**
 * Settles an open checkout against the provider before it is resumed or replaced.
 *
 * @returns `authorized` when the buyer already accepted it, `released` when another
 * checkout can start, `open` when the same payment page still works
 */
async function settleOpenCheckout(
  provider: PaymentProvider,
  accountId: string,
  reservation: CheckoutReservationRow,
): Promise<'authorized' | 'released' | 'open'> {
  const externalSubscriptionId = reservation.external_subscription_id;
  if (!externalSubscriptionId) return 'open';

  const isResumable = reservation.action === 'resume';
  const snapshot = await readOpenCheckout(provider, reservation, externalSubscriptionId);
  if (!snapshot) {
    if (isResumable) return 'open';
    throw new Error('billing_checkout_snapshot_missing');
  }

  const identity = { accountId, provider: provider.name, externalSubscriptionId };
  const logFields = { component: 'billing', ...identity, intentId: reservation.intent_id };
  if (snapshot.status !== 'incomplete' && snapshot.status !== 'canceled') {
    // Its notice may have been lost, so the real state is saved here.
    await reduceBillingEvent({
      ...identity,
      type: 'subscription_updated',
      externalEventId: `iroko:synced:${externalSubscriptionId}:${snapshot.status}:${snapshot.providerVersion ?? ''}`,
      status: snapshot.status,
      cancelAtPeriodEnd: snapshot.cancelAtPeriodEnd,
      raw: { source: 'iroko' },
    });
    logger.warn(
      { ...logFields, action: 'billing.checkout.synced', status: snapshot.status },
      'Authorized billing checkout was waiting for its notice',
    );
    return 'authorized';
  }

  if (snapshot.status === 'incomplete') {
    if (isResumable) return 'open';
    if (!provider.cancelSubscription) {
      throw new Error('billing_capability_not_supported:cancelImmediately');
    }
    await provider.cancelSubscription({ externalSubscriptionId, timing: 'immediate' });
  }
  await recordCancellation(identity);
  logger.info(
    { ...logFields, action: 'billing.checkout.replaced' },
    'Abandoned billing checkout replaced',
  );
  return 'released';
}

/**
 * Starts checkout after authorization and paid-state checks. Mercado Pago is
 * coordinated through a durable reservation before its non-idempotent POST.
 */
export async function startBillingCheckout(
  input: StartBillingCheckoutInput,
): Promise<CheckoutStartResult> {
  await requireAccountRole(input.accountId, BILLING_MUTATION_ROLES);

  const supabase = await createClient();
  const { data, error } = await supabase.rpc('get_billing_overview', {
    p_account_id: input.accountId,
  });
  if (error) throw new Error(`billing_overview_failed:${error.code ?? 'unknown'}`);

  const current = data?.[0];
  if (current && current.plan_slug !== 'free' && BLOCKING_PAID_STATUSES.has(current.status)) {
    throw new Error('active_paid_subscription_exists');
  }

  const provider = getPaymentProvider(input.provider);
  if (provider.name !== 'mercadopago') {
    const checkout = await provider.createCheckout(input);
    return {
      kind: 'redirect',
      url: checkout.url,
      intentId:
        checkout.externalCheckoutId ?? checkout.externalSubscriptionId ?? crypto.randomUUID(),
    };
  }

  const providerPrice = await getProviderPrice({
    planSlug: input.planSlug,
    interval: input.interval,
    provider: 'mercadopago',
    currency: 'CLP',
  });
  let reservation = await reserveCheckout(input.accountId, providerPrice.planId);
  if (reservation.action === 'replace' || reservation.action === 'resume') {
    const outcome = await settleOpenCheckout(provider, input.accountId, reservation);
    if (outcome === 'authorized') return { kind: 'processing', intentId: reservation.intent_id };
    if (outcome === 'released') {
      reservation = await reserveCheckout(input.accountId, providerPrice.planId);
    }
  }
  if (reservation.action === 'replace') throw new Error('billing_checkout_replace_failed');

  if (reservation.action === 'resume') {
    if (!reservation.url) throw new Error('billing_checkout_resume_url_missing');
    return { kind: 'redirect', url: reservation.url, intentId: reservation.intent_id };
  }
  if (reservation.action !== 'create') {
    return { kind: reservation.action, intentId: reservation.intent_id };
  }

  let checkout;
  try {
    checkout = await provider.createCheckout({
      ...input,
      externalReference: reservation.intent_id,
    });
  } catch (providerError) {
    const outcomeUnknown = !isDeterministicMercadoPagoRejection(providerError);
    await markCheckoutFailure({
      accountId: input.accountId,
      intentId: reservation.intent_id,
      failureCode: outcomeUnknown ? 'provider_outcome_unknown' : 'provider_rejected',
      outcomeUnknown,
      reason: providerError instanceof Error ? providerError.message : 'unknown_error',
    });
    if (outcomeUnknown) return { kind: 'needs_review', intentId: reservation.intent_id };
    throw providerError;
  }

  if (!checkout.externalSubscriptionId) {
    await markCheckoutFailure({
      accountId: input.accountId,
      intentId: reservation.intent_id,
      failureCode: 'provider_response_missing_subscription_id',
      outcomeUnknown: true,
      reason: 'provider response carried no subscription id',
    });
    return { kind: 'needs_review', intentId: reservation.intent_id };
  }

  const { error: attachError } = await createAdminClient().rpc('attach_billing_checkout_remote', {
    p_intent_id: reservation.intent_id,
    p_external_subscription_id: checkout.externalSubscriptionId,
    p_checkout_url: checkout.url,
  });
  if (attachError) {
    await markCheckoutFailure({
      accountId: input.accountId,
      intentId: reservation.intent_id,
      failureCode: 'remote_created_local_attach_failed',
      outcomeUnknown: true,
      reason: `attach_billing_checkout_remote:${attachError.code ?? 'unknown'}`,
    });
    return { kind: 'needs_review', intentId: reservation.intent_id };
  }

  logger.info(
    {
      component: 'billing',
      action: 'billing.checkout.started',
      provider: 'mercadopago',
      accountId: input.accountId,
      intentId: reservation.intent_id,
      externalSubscriptionId: checkout.externalSubscriptionId,
      planSlug: input.planSlug,
    },
    'Billing checkout started',
  );
  return { kind: 'redirect', url: checkout.url, intentId: reservation.intent_id };
}

/** Cancels an existing provider subscription only through advertised capabilities. */
export async function cancelBillingSubscription(
  input: CancelBillingSubscriptionInput,
): Promise<void> {
  await requireAccountRole(input.accountId, BILLING_MUTATION_ROLES);

  const supabase = await createClient();
  const { data, error } = await supabase.rpc('get_billing_overview', {
    p_account_id: input.accountId,
  });
  if (error) throw new Error(`billing_overview_failed:${error.code ?? 'unknown'}`);

  const current = data?.[0];
  if (!current?.external_subscription_id) throw new Error('billing_subscription_not_found');
  if (current.status === 'canceled') return;

  const provider = getPaymentProvider(current.provider);
  assertProviderCapability(
    provider.capabilities,
    input.timing === 'immediate' ? 'cancelImmediately' : 'cancelAtPeriodEnd',
  );
  if (!provider.cancelSubscription) {
    throw new Error(
      `billing_capability_not_supported:${
        input.timing === 'immediate' ? 'cancelImmediately' : 'cancelAtPeriodEnd'
      }`,
    );
  }

  await provider.cancelSubscription({
    externalSubscriptionId: current.external_subscription_id,
    timing: input.timing,
  });
  if (input.timing !== 'immediate') return;

  try {
    await recordCancellation({
      accountId: input.accountId,
      provider: provider.name,
      externalSubscriptionId: current.external_subscription_id,
    });
  } catch (recordError) {
    // The provider already canceled it; its notice will update the local copy.
    logger.error(
      {
        component: 'billing',
        action: 'billing.cancel.record_failed',
        provider: provider.name,
        accountId: input.accountId,
        externalSubscriptionId: current.external_subscription_id,
        reason: recordError instanceof Error ? recordError.message : 'unknown_error',
      },
      'Confirmed cancellation could not be recorded',
    );
  }
}

async function readActiveSubscription(accountId: string) {
  await requireAccountRole(accountId, BILLING_MUTATION_ROLES);

  const supabase = await createClient();
  const { data, error } = await supabase.rpc('get_billing_overview', { p_account_id: accountId });
  if (error) throw new Error(`billing_overview_failed:${error.code ?? 'unknown'}`);

  const current = data?.[0];
  if (!current?.external_subscription_id) throw new Error('billing_subscription_not_found');
  if (current.status !== 'active') throw new Error('billing_subscription_not_active');
  return { ...current, provider: getPaymentProvider(current.provider) };
}

/** Returns the provider page where the owner replaces the card of the active subscription. */
export async function getBillingPaymentMethodUrl(input: { accountId: string }): Promise<string> {
  const { provider, external_subscription_id: externalSubscriptionId } =
    await readActiveSubscription(input.accountId);
  assertProviderCapability(provider.capabilities, 'updatePaymentMethod');
  if (!provider.getPaymentMethodUpdateUrl) {
    throw new Error('billing_capability_not_supported:updatePaymentMethod');
  }
  return provider.getPaymentMethodUpdateUrl(externalSubscriptionId);
}

/**
 * Schedules a plan for the next charge, or undoes the scheduled one when given the current plan.
 *
 * @returns `scheduled` for a new plan, `kept` when the current plan was restored
 */
export async function changeBillingPlan(input: {
  accountId: string;
  planSlug: string;
}): Promise<'scheduled' | 'kept'> {
  const current = await readActiveSubscription(input.accountId);
  const { provider, external_subscription_id: externalSubscriptionId } = current;
  assertProviderCapability(provider.capabilities, 'changePlan');
  if (!provider.changePlan) throw new Error('billing_capability_not_supported:changePlan');
  if (current.plan_interval === 'one_time') throw new Error('billing_subscription_not_active');

  const keepsCurrentPlan = input.planSlug === current.plan_slug;
  if (keepsCurrentPlan && !current.pending_plan_slug) throw new Error('billing_plan_unchanged');
  const wasAlreadyScheduled = current.pending_plan_slug === input.planSlug;
  // The provider already charges the scheduled price, so that change must be undone first.
  if (!keepsCurrentPlan && current.pending_plan_slug && !wasAlreadyScheduled) {
    throw new Error('billing_plan_change_pending');
  }

  const price = await getProviderPrice({
    planSlug: input.planSlug,
    interval: current.plan_interval,
    provider: provider.name,
    currency: 'CLP',
  });

  const admin = createAdminClient();
  const setPendingPlan = async (pending?: { planId: string; amount: number }): Promise<void> => {
    const { error } = await admin.rpc('set_billing_pending_plan', {
      p_account_id: input.accountId,
      p_provider: provider.name,
      p_external_subscription_id: externalSubscriptionId,
      ...(pending ? { p_plan_id: pending.planId, p_amount: pending.amount } : {}),
    });
    if (error) throw new Error(`billing_pending_plan_failed:${error.code ?? 'unknown'}`);
  };

  // Saved first: a charge at the new price must always find the plan it pays for.
  if (!keepsCurrentPlan) await setPendingPlan({ planId: price.planId, amount: price.amount });

  const logFields = {
    component: 'billing',
    provider: provider.name,
    accountId: input.accountId,
    externalSubscriptionId,
    planSlug: input.planSlug,
  };
  try {
    await provider.changePlan({
      externalSubscriptionId,
      planName: price.planName,
      amount: price.amount,
      currency: price.currency,
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'unknown_error';
    if (isDeterministicMercadoPagoRejection(error)) {
      logger.warn(
        { ...logFields, action: 'billing.plan_change.rejected', reason },
        'Billing plan change rejected by the provider',
      );
      if (!keepsCurrentPlan && !wasAlreadyScheduled) await setPendingPlan();
    } else {
      logger.error(
        { ...logFields, action: 'billing.plan_change.outcome_unknown', reason },
        'Billing plan change outcome is unknown',
      );
    }
    throw error;
  }

  if (keepsCurrentPlan) await setPendingPlan();
  logger.info(
    { ...logFields, action: `billing.plan_change.${keepsCurrentPlan ? 'undone' : 'scheduled'}` },
    'Billing plan change saved',
  );
  return keepsCurrentPlan ? 'kept' : 'scheduled';
}
