'use server';

import { after } from 'next/server';
import { getLocale } from 'next-intl/server';
import { z } from 'zod';
import { appConfig } from '@/config/app.config';

import { getActiveAccountId, requireAccountRole } from '@/lib/active-account';
import { captureServer } from '@/lib/analytics/server';
import { readBillingCatalog } from '@/lib/billing/public-catalog';
import { getPaymentProvider } from '@/lib/billing/registry';
import { mapBillingPaymentHealth, type BillingPaymentHealth } from '@/lib/billing/payment-health';
import {
  cancelBillingSubscription,
  changeBillingPlan,
  getBillingPaymentMethodUrl,
  startBillingCheckout,
} from '@/lib/billing/service';
import { signMockPayload, verifyMockPayload } from '@/lib/billing/signing';
import { mockCheckoutSchema } from '@/lib/billing/mock-schemas';
import { isMockBillingAllowed } from '@/lib/billing/mock-policy';
import type { NormalizedBillingEvent } from '@/lib/billing/events';
import type { CheckoutStartResult, SubscriptionStatus } from '@/lib/billing/types';
import { handleProviderWebhook } from '@/lib/billing/webhook-handler';
import { logger } from '@/lib/logger';
import { BILLING_MUTATION_ROLES } from '@/lib/permissions';
import { withServerAction } from '@/lib/server-action';
import { createClient } from '@/lib/supabase/server';
import { env } from '@/env';
import type { ProviderCapabilities } from '@/lib/billing/capabilities';

export type ActionResult<T> = { data: T | null; error?: string };

export type CheckoutConfirmationState = 'pending' | 'confirmed' | 'failed' | 'not_found';

export interface CheckoutConfirmation {
  state: CheckoutConfirmationState;
  externalSubscriptionId: string;
  status: SubscriptionStatus | null;
}

export interface PlanRow {
  slug: string;
  name: string;
  description: string | null;
  interval: 'month' | 'year' | 'one_time';
  price: number;
  currency: string;
  trialDays: number;
  features: Record<string, boolean>;
  limits: Record<string, number>;
}

export interface BillingOverview {
  planSlug: string;
  planName: string;
  planInterval: 'month' | 'year' | 'one_time';
  status: string;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  trialEnd: string | null;
  provider: string;
  externalSubscriptionId: string | null;
  /** Plan that starts with the next charge; null when no change is scheduled. */
  pendingPlanSlug: string | null;
  pendingPlanName: string | null;
  capabilities: ProviderCapabilities;
}

const NO_PROVIDER_CAPABILITIES: ProviderCapabilities = {
  customerPortal: false,
  cancelImmediately: false,
  cancelAtPeriodEnd: false,
  updatePaymentMethod: false,
  changePlan: false,
  pauseSubscription: false,
};

function getProviderCapabilities(providerName: string): ProviderCapabilities {
  try {
    return getPaymentProvider(providerName).capabilities ?? NO_PROVIDER_CAPABILITIES;
  } catch {
    return NO_PROVIDER_CAPABILITIES;
  }
}

export interface Invoice {
  id: string;
  number: string | null;
  status: string;
  currency: string;
  total: number;
  amountPaid: number;
  hostedUrl: string | null;
  pdfUrl: string | null;
  createdAt: string;
  /** Provider's number for the successful payment; null while nothing was paid. */
  paymentReference: string | null;
}

export interface InvoicesPage {
  entries: Invoice[];
  nextCursor: { createdAt: string; id: string } | null;
}

const invoicesQuerySchema = z.object({
  limit: z.number().int().min(1).max(100).default(10),
  cursor: z.object({ createdAt: z.string(), id: z.uuid() }).optional(),
});

const checkoutSchema = z.object({
  planSlug: z.enum(['pro', 'scale']),
  interval: z.enum(['month', 'year']),
});

const planChangeSchema = checkoutSchema.pick({ planSlug: true });

const checkoutConfirmationSchema = z.object({
  externalSubscriptionId: z.string().trim().min(1).max(255),
});

/** Inicia el checkout del plan elegido; devuelve la URL a la que redirigir. */
export const startCheckout = withServerAction(async function startCheckout(input: {
  planSlug: string;
  interval: string;
}): Promise<ActionResult<CheckoutStartResult>> {
  if (!appConfig.features.billing) return { data: null, error: 'module_disabled' };
  const parsed = checkoutSchema.safeParse(input);
  if (!parsed.success) return { data: null, error: 'validation_error' };

  if (getPaymentProvider().name === 'mercadopago' && parsed.data.interval !== 'month') {
    return { data: null, error: 'validation_error' };
  }

  const accountId = await getActiveAccountId();
  if (!accountId) return { data: null, error: 'no_account' };

  const supabase = await createClient();
  const { data: claimsData } = await supabase.auth.getClaims();
  const userId = claimsData?.claims.sub;
  // Personal accounts are provisioned with the same ID as the Auth user.
  if (accountId === userId) return { data: null, error: 'not_authorized' };
  const customerEmail = claimsData?.claims.email;
  if (typeof customerEmail !== 'string' || customerEmail.length === 0) {
    return { data: null, error: 'not_authenticated' };
  }

  // The provider returns the buyer here, so keep them in the language they started in.
  const locale = await getLocale();
  let checkout: CheckoutStartResult;
  try {
    checkout = await startBillingCheckout({
      accountId,
      customerEmail,
      planSlug: parsed.data.planSlug,
      interval: parsed.data.interval,
      successUrl: `${env.SITE_URL}/${locale}/dashboard/billing?status=success`,
      cancelUrl: `${env.SITE_URL}/${locale}/dashboard/billing?status=cancelled`,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'checkout_failed';
    if (message === 'not_authorized' || message === 'active_paid_subscription_exists') {
      return { data: null, error: message };
    }
    logger.error({ action: 'billing.checkout', accountId }, message);
    return { data: null, error: 'checkout_failed' };
  }

  if (userId) {
    after(() =>
      captureServer({
        event: 'checkout_started',
        properties: { plan_slug: parsed.data.planSlug, interval: parsed.data.interval },
        distinctId: userId,
        accountId,
      }),
    );
  }

  return { data: checkout };
});

/** Confirma el pago simulado: firma el evento y lo entrega al webhook real. */
export const confirmMockCheckout = withServerAction(async function confirmMockCheckout(input: {
  data: string;
}): Promise<ActionResult<{ redirectUrl: string }>> {
  if (!isMockBillingAllowed({ nodeEnv: env.NODE_ENV, allowMockBilling: env.ALLOW_MOCK_BILLING }))
    return { data: null, error: 'mock_billing_disabled' };
  const parsed = mockCheckoutSchema.safeParse(await verifyMockPayload(input.data));
  if (!parsed.success) return { data: null, error: 'invalid_token' };
  const token = parsed.data;

  const accountId = await getActiveAccountId();
  if (accountId !== token.accountId) return { data: null, error: 'not_authorized' };

  const supabase = await createClient();
  const { data: claimsData } = await supabase.auth.getClaims();
  const userId = claimsData?.claims.sub;
  if (!userId || userId === accountId) return { data: null, error: 'not_authorized' };

  try {
    await requireAccountRole(accountId, BILLING_MUTATION_ROLES);
  } catch {
    return { data: null, error: 'not_authorized' };
  }

  const now = new Date();
  const periodEnd = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
  const event: NormalizedBillingEvent = {
    provider: 'mock',
    externalEventId: `mock_evt_${token.accountId}_${now.getTime()}`,
    type: 'subscription_created',
    accountId: token.accountId,
    externalPriceId: `mock:${token.planSlug}:${token.interval}`,
    status: 'active',
    externalSubscriptionId: `mock_sub_${token.accountId}`,
    currentPeriodStart: now.toISOString(),
    currentPeriodEnd: periodEnd.toISOString(),
    cancelAtPeriodEnd: false,
    raw: { interval: token.interval },
  };

  const signed = await signMockPayload(event);
  const res = await handleProviderWebhook('mock', signed, 'mock');
  if (res.status >= 400) {
    logger.warn({ action: 'billing.mock_confirm', status: res.status }, 'mock webhook failed');
    return { data: null, error: 'checkout_failed' };
  }
  return { data: { redirectUrl: token.successUrl } };
});

/** Keeps database details out of the browser. */
function publicReadError(error: { message: string }): 'not_authorized' | 'fetch_failed' {
  return error.message === 'not_authorized' ? 'not_authorized' : 'fetch_failed';
}

const cancellationSchema = z.object({
  timing: z.enum(['immediate', 'period_end']).default('period_end'),
});

/** Cancela inmediatamente o al cierre del período, según la capacidad del proveedor. */
export const cancelSubscription = withServerAction(async function cancelSubscription(
  input: z.input<typeof cancellationSchema> = {},
): Promise<ActionResult<true>> {
  const parsed = cancellationSchema.safeParse(input);
  if (!parsed.success) return { data: null, error: 'validation_error' };

  const { timing } = parsed.data;
  const accountId = await getActiveAccountId();
  if (!accountId) return { data: null, error: 'no_account' };

  try {
    await requireAccountRole(accountId, BILLING_MUTATION_ROLES);
  } catch {
    return { data: null, error: 'not_authorized' };
  }

  const supabase = await createClient();
  const { data: claimsData } = await supabase.auth.getClaims();
  const userId = claimsData?.claims.sub;

  const { data: overview, error } = await supabase.rpc('get_billing_overview', {
    p_account_id: accountId,
  });
  if (error) return { data: null, error: publicReadError(error) };
  const current = overview?.[0];
  if (!current) return { data: null, error: 'no_subscription' };

  if (current.provider !== 'mock') {
    if (!current.external_subscription_id) return { data: null, error: 'no_subscription' };
    try {
      await cancelBillingSubscription({ accountId, timing });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'cancel_failed';
      if (message === 'billing_subscription_not_found') {
        return { data: null, error: 'no_subscription' };
      }
      if (message.startsWith('billing_capability_not_supported:')) {
        return { data: null, error: 'cancel_not_supported' };
      }
      logger.error({ action: 'billing.cancel', accountId }, message);
      return { data: null, error: 'cancel_failed' };
    }
    if (userId) {
      after(() =>
        captureServer({
          event: 'subscription_cancel_requested',
          properties: {},
          distinctId: userId,
          accountId,
        }),
      );
    }
    return { data: true };
  }

  if (!isMockBillingAllowed({ nodeEnv: env.NODE_ENV, allowMockBilling: env.ALLOW_MOCK_BILLING }))
    return { data: null, error: 'mock_billing_disabled' };
  const now = new Date();
  const event: NormalizedBillingEvent =
    timing === 'immediate' ?
      {
        provider: 'mock',
        externalEventId: `mock_cancel_${accountId}_${now.getTime()}`,
        type: 'subscription_canceled',
        accountId,
        externalSubscriptionId: current.external_subscription_id ?? `mock_sub_${accountId}`,
        canceledAt: now.toISOString(),
        raw: { interval: current.plan_interval },
      }
    : {
        provider: 'mock',
        externalEventId: `mock_cancel_${accountId}_${now.getTime()}`,
        type: 'subscription_updated',
        accountId,
        status: current.status,
        externalSubscriptionId: current.external_subscription_id ?? `mock_sub_${accountId}`,
        cancelAtPeriodEnd: true,
        raw: { interval: current.plan_interval },
      };
  const signed = await signMockPayload(event);
  const res = await handleProviderWebhook('mock', signed, 'mock');
  if (res.status >= 400) return { data: null, error: 'cancel_failed' };
  if (userId) {
    after(() =>
      captureServer({
        event: 'subscription_cancel_requested',
        properties: {},
        distinctId: userId,
        accountId,
      }),
    );
  }
  return { data: true };
});

/** Runs an owner operation on the active subscription and hides provider error details. */
async function manageSubscription<T>(
  action: string,
  run: (accountId: string) => Promise<T>,
): Promise<ActionResult<T>> {
  if (!appConfig.features.billing) return { data: null, error: 'module_disabled' };
  const accountId = await getActiveAccountId();
  if (!accountId) return { data: null, error: 'no_account' };

  try {
    return { data: await run(accountId) };
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : 'operation_failed';
    if (message === 'not_authorized') return { data: null, error: message };
    if (message === 'billing_subscription_not_found') {
      return { data: null, error: 'no_subscription' };
    }
    if (message === 'billing_subscription_not_active') {
      return { data: null, error: 'subscription_not_active' };
    }
    if (message.startsWith('billing_capability_not_supported:')) {
      return { data: null, error: 'not_supported' };
    }
    logger.error({ action, accountId }, message);
    return { data: null, error: 'operation_failed' };
  }
}

/** Devuelve la página del proveedor donde el titular cambia la tarjeta. */
export const startPaymentMethodUpdate = withServerAction(
  async function startPaymentMethodUpdate(): Promise<ActionResult<{ url: string }>> {
    return manageSubscription('billing.payment_method_update', async (accountId) => ({
      url: await getBillingPaymentMethodUrl({ accountId }),
    }));
  },
);

/** Programa el plan elegido para el próximo cobro; con el plan actual, deshace el cambio. */
export const changePlan = withServerAction(async function changePlan(input: {
  planSlug: string;
}): Promise<ActionResult<'scheduled' | 'kept'>> {
  const parsed = planChangeSchema.safeParse(input);
  if (!parsed.success) return { data: null, error: 'validation_error' };
  return manageSubscription('billing.plan_change', (accountId) =>
    changeBillingPlan({ accountId, planSlug: parsed.data.planSlug }),
  );
});

/** Planes activos + suscripción vigente (overview null si no es owner/admin). */
export const getBillingData = withServerAction(async function getBillingData(): Promise<
  ActionResult<{
    plans: PlanRow[];
    overview: BillingOverview | null;
    paymentHealth: BillingPaymentHealth;
    checkoutAvailable: boolean;
  }>
> {
  const accountId = await getActiveAccountId();
  if (!accountId) return { data: null, error: 'no_account' };
  const supabase = await createClient();
  const [catalog, overviewResult, paymentHealthResult, { data: session }] = await Promise.all([
    readBillingCatalog(),
    supabase.rpc('get_billing_overview', { p_account_id: accountId }),
    supabase.rpc('get_billing_payment_health', { p_account_id: accountId }),
    supabase.auth.getClaims(),
  ]);
  if (catalog.error) return { data: null, error: 'fetch_failed' };

  const overviewNotAuthorized =
    overviewResult.error?.code === '42501' || overviewResult.error?.message === 'not_authorized';
  if (overviewResult.error && !overviewNotAuthorized) {
    return { data: null, error: 'fetch_failed' };
  }

  const paymentHealthNotAuthorized =
    paymentHealthResult.error?.code === '42501' ||
    paymentHealthResult.error?.message === 'not_authorized';
  if (paymentHealthResult.error && !paymentHealthNotAuthorized) {
    return { data: null, error: 'fetch_failed' };
  }

  const overview = overviewNotAuthorized ? null : overviewResult.data;
  const mappedPlans: PlanRow[] = catalog.plans.map(({ amount, ...plan }) => ({
    ...plan,
    price: amount,
  }));
  const o = overview?.[0];
  const mappedOverview: BillingOverview | null =
    o ?
      {
        planSlug: o.plan_slug,
        planName: o.plan_name,
        planInterval: o.plan_interval,
        status: o.status,
        currentPeriodEnd: o.current_period_end,
        cancelAtPeriodEnd: o.cancel_at_period_end,
        trialEnd: o.trial_end,
        provider: o.provider,
        externalSubscriptionId: o.external_subscription_id,
        pendingPlanSlug: o.pending_plan_slug ?? null,
        pendingPlanName: o.pending_plan_name ?? null,
        capabilities: getProviderCapabilities(o.provider),
      }
    : null;
  return {
    data: {
      plans: mappedPlans,
      overview: mappedOverview,
      paymentHealth: mapBillingPaymentHealth(
        paymentHealthNotAuthorized ? null : paymentHealthResult.data?.[0],
      ),
      checkoutAvailable: catalog.checkoutAvailable && accountId !== session?.claims.sub,
    },
  };
});

/** Reads confirmation for one exact Mercado Pago subscription in the active account. */
export const getCheckoutConfirmation = withServerAction(
  async function getCheckoutConfirmation(input: {
    externalSubscriptionId: string;
  }): Promise<ActionResult<CheckoutConfirmation>> {
    const parsed = checkoutConfirmationSchema.safeParse(input);
    if (!parsed.success) return { data: null, error: 'validation_error' };

    const accountId = await getActiveAccountId();
    if (!accountId) return { data: null, error: 'no_account' };

    const supabase = await createClient();
    const { data, error } = await supabase.rpc('get_billing_checkout_confirmation', {
      p_account_id: accountId,
      p_external_subscription_id: parsed.data.externalSubscriptionId,
    });
    if (error) {
      return {
        data: null,
        error:
          error.code === '42501' || error.message === 'not_authorized' ?
            'not_authorized'
          : 'fetch_failed',
      };
    }

    const row = data?.[0];
    return {
      data: {
        state: (row?.state ?? 'not_found') as CheckoutConfirmationState,
        externalSubscriptionId: row?.external_subscription_id ?? parsed.data.externalSubscriptionId,
        status: (row?.status as SubscriptionStatus | null | undefined) ?? null,
      },
    };
  },
);

/** Historial de facturas paginado por keyset (null si no es owner/admin). */
export const listInvoices = withServerAction(async function listInvoices(input: {
  limit?: number;
  cursor?: { createdAt: string; id: string };
}): Promise<ActionResult<InvoicesPage>> {
  const parsed = invoicesQuerySchema.safeParse(input);
  if (!parsed.success) return { data: null, error: 'validation_error' };

  const accountId = await getActiveAccountId();
  if (!accountId) return { data: null, error: 'no_account' };

  const { limit, cursor } = parsed.data;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('list_account_invoices', {
    p_account_id: accountId,
    p_limit: limit,
    p_cursor_created_at: cursor?.createdAt ?? undefined,
    p_cursor_id: cursor?.id ?? undefined,
  });
  if (error) return { data: null, error: publicReadError(error) };

  const entries: Invoice[] = (data ?? []).map((row) => ({
    id: row.id,
    number: row.number,
    status: row.status,
    currency: row.currency,
    total: row.total,
    amountPaid: row.amount_paid,
    hostedUrl: row.hosted_url,
    pdfUrl: row.pdf_url,
    createdAt: row.created_at,
    paymentReference: row.payment_reference ?? null,
  }));
  const last = entries.at(-1);
  const nextCursor =
    entries.length === limit && last ? { createdAt: last.createdAt, id: last.id } : null;

  return { data: { entries, nextCursor } };
});
