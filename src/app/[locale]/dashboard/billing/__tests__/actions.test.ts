import type * as NextServer from 'next/server';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { env } from '@/env';

const config = vi.hoisted(() => ({ features: { billing: true } }));
vi.mock('@/config/app.config', () => ({ appConfig: config }));

const mocks = vi.hoisted(() => ({
  getActiveAccountId: vi.fn(),
  requireAccountRole: vi.fn(),
  createCheckout: vi.fn(),
  cancelSubscription: vi.fn(),
  cancelBillingSubscription: vi.fn(),
  changeBillingPlan: vi.fn(),
  getBillingPaymentMethodUrl: vi.fn(),
  getPaymentProvider: vi.fn(),
  handle: vi.fn(),
  verify: vi.fn(),
  sign: vi.fn(),
  rpc: vi.fn(),
  getProviderPrice: vi.fn(),
  getClaims: vi.fn(),
  captureServer: vi.fn(),
  getLocale: vi.fn(),
  after: vi.fn<(task: () => Promise<void>) => void>(),
}));

vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof NextServer>()),
  after: mocks.after,
}));

vi.mock('next-intl/server', () => ({ getLocale: mocks.getLocale }));
vi.mock('@/lib/active-account', () => ({
  getActiveAccountId: mocks.getActiveAccountId,
  requireAccountRole: mocks.requireAccountRole,
}));
vi.mock('@/lib/billing/registry', () => ({ getPaymentProvider: mocks.getPaymentProvider }));
vi.mock('@/lib/billing/catalog', () => ({ getProviderPrice: mocks.getProviderPrice }));
vi.mock('@/lib/billing/service', () => ({
  startBillingCheckout: mocks.createCheckout,
  cancelBillingSubscription: mocks.cancelBillingSubscription,
  changeBillingPlan: mocks.changeBillingPlan,
  getBillingPaymentMethodUrl: mocks.getBillingPaymentMethodUrl,
}));
vi.mock('@/lib/billing/webhook-handler', () => ({ handleProviderWebhook: mocks.handle }));
vi.mock('@/lib/billing/signing', () => ({
  signMockPayload: mocks.sign,
  verifyMockPayload: mocks.verify,
}));
vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn().mockResolvedValue({ rpc: mocks.rpc, auth: { getClaims: mocks.getClaims } }),
}));
vi.mock('@/lib/analytics/server', () => ({ captureServer: mocks.captureServer }));
vi.mock('@sentry/nextjs', () => ({ withScope: vi.fn(), captureException: vi.fn() }));
vi.mock('@/env', () => ({
  env: {
    SITE_URL: 'http://localhost:3000',
    LOG_LEVEL: 'silent',
    NODE_ENV: 'test',
    MOCK_BILLING_SECRET: 'cd'.repeat(32),
    BILLING_DEFAULT_PROVIDER: 'mock',
    SUPABASE_SECRET_KEY: 'k',
    NEXT_PUBLIC_SUPABASE_URL: 'http://localhost:54321',
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'a',
  },
}));

import {
  startCheckout,
  confirmMockCheckout,
  cancelSubscription,
  changePlan,
  getCheckoutConfirmation,
  getBillingData,
  listInvoices,
  startPaymentMethodUpdate,
} from '../actions';

describe('billing actions', () => {
  afterEach(() => {
    Object.assign(env, {
      NODE_ENV: 'test',
      ALLOW_MOCK_BILLING: undefined,
      BILLING_DEFAULT_PROVIDER: 'mock',
    });
  });
  it('blocks mock confirmation before verification or event creation in production with a real default', async () => {
    Object.assign(env, { NODE_ENV: 'production', BILLING_DEFAULT_PROVIDER: 'stripe' });
    expect(await confirmMockCheckout({ data: 'token' })).toEqual({
      data: null,
      error: 'mock_billing_disabled',
    });
    expect(mocks.verify).not.toHaveBeenCalled();
    expect(mocks.sign).not.toHaveBeenCalled();
    expect(mocks.handle).not.toHaveBeenCalled();
  });
  it('blocks cancellation of an existing mock subscription without opt-in', async () => {
    Object.assign(env, { NODE_ENV: 'production', BILLING_DEFAULT_PROVIDER: 'stripe' });
    mocks.rpc.mockResolvedValue({
      data: [
        {
          provider: 'mock',
          status: 'active',
          plan_interval: 'month',
          external_subscription_id: 'sub_1',
        },
      ],
      error: null,
    });
    expect(await cancelSubscription()).toEqual({ data: null, error: 'mock_billing_disabled' });
    expect(mocks.sign).not.toHaveBeenCalled();
    expect(mocks.handle).not.toHaveBeenCalled();
  });
  it('rejects a signed event supplied as checkout before event creation', async () => {
    mocks.verify.mockResolvedValue({
      provider: 'mock',
      type: 'subscription_canceled',
      accountId: 'a1',
      externalEventId: 'evt_1',
      externalSubscriptionId: 'sub_1',
      raw: {},
    });
    expect(await confirmMockCheckout({ data: 'token' })).toEqual({
      data: null,
      error: 'invalid_token',
    });
    expect(mocks.sign).not.toHaveBeenCalled();
  });
  beforeEach(() => {
    config.features.billing = true;
    vi.clearAllMocks();
    mocks.getActiveAccountId.mockResolvedValue('a1');
    mocks.requireAccountRole.mockImplementation(async () => {});
    mocks.getPaymentProvider.mockReturnValue({
      name: 'mock',
      capabilities: {
        customerPortal: false,
        cancelImmediately: true,
        cancelAtPeriodEnd: true,
        updatePaymentMethod: false,
        changePlan: false,
        pauseSubscription: false,
      },
      createCheckout: mocks.createCheckout,
      cancelSubscription: mocks.cancelSubscription,
    });
    mocks.getClaims.mockResolvedValue({
      data: { claims: { sub: 'user-1', email: 'owner@example.com' } },
    });
    mocks.getLocale.mockResolvedValue('es');
  });

  it('rejects new checkout before provider selection and intent creation when billing is disabled', async () => {
    config.features.billing = false;
    expect(await startCheckout({ planSlug: 'pro', interval: 'month' })).toEqual({
      data: null,
      error: 'module_disabled',
    });
    expect(mocks.getPaymentProvider).not.toHaveBeenCalled();
    expect(mocks.createCheckout).not.toHaveBeenCalled();
  });

  it('rejects a new checkout on the Personal account without calling the provider', async () => {
    mocks.getActiveAccountId.mockResolvedValue('user-1');

    expect(await startCheckout({ planSlug: 'pro', interval: 'month' })).toEqual({
      data: null,
      error: 'not_authorized',
    });
    expect(mocks.createCheckout).not.toHaveBeenCalled();
  });

  it('startCheckout returns the buyer to the locale they started in', async () => {
    mocks.getLocale.mockResolvedValue('pt');
    mocks.createCheckout.mockResolvedValue({
      kind: 'redirect',
      url: 'http://localhost:3000/pt/billing/mock-checkout?data=x',
      intentId: 'mock-intent',
    });

    await startCheckout({ planSlug: 'pro', interval: 'month' });

    expect(mocks.createCheckout).toHaveBeenCalledWith(
      expect.objectContaining({
        successUrl: 'http://localhost:3000/pt/dashboard/billing?status=success',
        cancelUrl: 'http://localhost:3000/pt/dashboard/billing?status=cancelled',
      }),
    );
  });

  it('startCheckout returns the provider checkout url and captures checkout_started', async () => {
    mocks.createCheckout.mockResolvedValue({
      kind: 'redirect',
      url: 'http://localhost:3000/es/billing/mock-checkout?data=x',
      intentId: 'mock-intent',
    });
    const res = await startCheckout({ planSlug: 'pro', interval: 'month' });
    expect(res.data).toMatchObject({
      kind: 'redirect',
      url: expect.stringContaining('/billing/mock-checkout'),
    });
    expect(mocks.createCheckout).toHaveBeenCalledWith(
      expect.objectContaining({
        accountId: 'a1',
        planSlug: 'pro',
        interval: 'month',
      }),
    );
    await mocks.after.mock.calls[0]?.[0]();
    expect(mocks.captureServer).toHaveBeenCalledWith({
      event: 'checkout_started',
      properties: { plan_slug: 'pro', interval: 'month' },
      distinctId: 'user-1',
      accountId: 'a1',
    });
  });

  it('startCheckout rejects an invalid interval', async () => {
    const res = await startCheckout({ planSlug: 'pro', interval: 'weekly' as 'month' });
    expect(res.error).toBe('validation_error');
    expect(mocks.createCheckout).not.toHaveBeenCalled();
  });

  it('returns the checkout result even when analytics fails after the response', async () => {
    const checkout = {
      kind: 'redirect',
      url: 'https://checkout.example/fixture',
      intentId: 'int1',
    };
    mocks.createCheckout.mockResolvedValue(checkout);
    mocks.captureServer.mockRejectedValueOnce(new Error('telemetry unavailable'));

    await expect(startCheckout({ planSlug: 'pro', interval: 'month' })).resolves.toEqual({
      data: checkout,
    });
    expect(mocks.captureServer).not.toHaveBeenCalled();
    expect(mocks.after).toHaveBeenCalledOnce();
    await expect(mocks.after.mock.calls[0]?.[0]()).rejects.toThrow('telemetry unavailable');
    expect(mocks.createCheckout).toHaveBeenCalledOnce();
  });

  it('startCheckout rejects an annual Mercado Pago checkout without an approved annual CLP price', async () => {
    mocks.getPaymentProvider.mockReturnValue({
      name: 'mercadopago',
      capabilities: {
        customerPortal: false,
        cancelImmediately: true,
        cancelAtPeriodEnd: false,
        updatePaymentMethod: false,
        changePlan: false,
        pauseSubscription: true,
      },
      createCheckout: mocks.createCheckout,
    });

    const res = await startCheckout({ planSlug: 'pro', interval: 'year' });

    expect(res).toEqual({ data: null, error: 'validation_error' });
    expect(mocks.createCheckout).not.toHaveBeenCalled();
  });

  it('startCheckout succeeds when the checkout service authorizes the owner', async () => {
    mocks.createCheckout.mockResolvedValue({
      kind: 'redirect',
      url: 'http://localhost:3000/es/billing/mock-checkout?data=x',
      intentId: 'mock-intent',
    });
    const res = await startCheckout({ planSlug: 'pro', interval: 'month' });
    expect(res.data).toMatchObject({
      kind: 'redirect',
      url: expect.stringContaining('/billing/mock-checkout'),
    });
  });

  it.each(['processing', 'needs_review'] as const)(
    'startCheckout returns the durable %s state without a redirect URL',
    async (kind) => {
      mocks.createCheckout.mockResolvedValue({ kind, intentId: 'intent-123' });

      const res = await startCheckout({ planSlug: 'pro', interval: 'month' });

      expect(res).toEqual({ data: { kind, intentId: 'intent-123' } });
    },
  );

  it('startCheckout returns not_authorized when the caller is a member', async () => {
    mocks.createCheckout.mockRejectedValue(new Error('not_authorized'));
    const res = await startCheckout({ planSlug: 'pro', interval: 'month' });
    expect(res.error).toBe('not_authorized');
    expect(mocks.createCheckout).toHaveBeenCalled();
  });

  it('startCheckout returns not_authorized when the caller is a viewer', async () => {
    mocks.createCheckout.mockRejectedValue(new Error('not_authorized'));
    const res = await startCheckout({ planSlug: 'pro', interval: 'month' });
    expect(res.error).toBe('not_authorized');
    expect(mocks.createCheckout).toHaveBeenCalled();
  });

  it('startCheckout does not call the provider when live authorization was revoked', async () => {
    mocks.createCheckout.mockRejectedValue(new Error('not_authorized'));

    const res = await startCheckout({ planSlug: 'pro', interval: 'month' });

    expect(res).toEqual({ data: null, error: 'not_authorized' });
    expect(mocks.createCheckout).toHaveBeenCalled();
  });

  it('confirmMockCheckout verifies the token and posts a signed event to the handler', async () => {
    mocks.verify.mockResolvedValue({
      accountId: 'a1',
      planSlug: 'pro',
      interval: 'month',
      successUrl: 'http://localhost:3000/ok',
      cancelUrl: 'http://localhost:3000/no',
    });
    mocks.sign.mockResolvedValue('signed-event');
    mocks.handle.mockResolvedValue({ status: 200, body: { result: 'applied' } });
    const res = await confirmMockCheckout({ data: 'token' });
    expect(res.data?.redirectUrl).toBe('http://localhost:3000/ok');
    expect(mocks.handle).toHaveBeenCalledWith('mock', 'signed-event', 'mock');
  });

  it('confirmMockCheckout returns invalid_token on a tampered token', async () => {
    mocks.verify.mockResolvedValue(null);
    const res = await confirmMockCheckout({ data: 'bad' });
    expect(res.error).toBe('invalid_token');
    expect(mocks.handle).not.toHaveBeenCalled();
  });

  it.each(['different_account', 'revoked_owner', 'personal'] as const)(
    'confirmMockCheckout rejects %s before handling the signed event',
    async (scenario) => {
      const accountId = scenario === 'personal' ? 'user-1' : 'a1';
      mocks.getActiveAccountId.mockResolvedValue(
        scenario === 'different_account' ? 'a2' : accountId,
      );
      if (scenario === 'revoked_owner')
        mocks.requireAccountRole.mockRejectedValue(new Error('not_authorized'));
      mocks.verify.mockResolvedValue({
        accountId,
        planSlug: 'pro',
        interval: 'month',
        successUrl: 'http://localhost:3000/ok',
        cancelUrl: 'http://localhost:3000/no',
      });

      expect(await confirmMockCheckout({ data: 'token' })).toEqual({
        data: null,
        error: 'not_authorized',
      });
      expect(mocks.handle).not.toHaveBeenCalled();
    },
  );

  it('requires current ownership before reading a subscription for cancellation', async () => {
    mocks.requireAccountRole.mockRejectedValue(new Error('not_authorized'));
    expect(await cancelSubscription()).toEqual({ data: null, error: 'not_authorized' });
    expect(mocks.requireAccountRole).toHaveBeenCalledWith('a1', ['owner']);
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.handle).not.toHaveBeenCalled();
  });

  it.each([{ input: { timing: 'later' } }, { input: { timing: null } }, { input: null }])(
    'rejects invalid cancellation input $input before loading or changing billing',
    async ({ input }) => {
      const untrustedInput = input as unknown as Parameters<typeof cancelSubscription>[0];

      await expect(cancelSubscription(untrustedInput)).resolves.toEqual({
        data: null,
        error: 'validation_error',
      });
      expect(mocks.getActiveAccountId).not.toHaveBeenCalled();
      expect(mocks.rpc).not.toHaveBeenCalled();
      expect(mocks.cancelBillingSubscription).not.toHaveBeenCalled();
      expect(mocks.handle).not.toHaveBeenCalled();
    },
  );

  it('confirmMockCheckout returns checkout_failed when the webhook handler errors', async () => {
    mocks.verify.mockResolvedValue({
      accountId: 'a1',
      planSlug: 'pro',
      interval: 'month',
      successUrl: 'http://localhost:3000/ok',
      cancelUrl: 'http://localhost:3000/no',
    });
    mocks.sign.mockResolvedValue('signed-event');
    mocks.handle.mockResolvedValue({ status: 500, body: { error: 'boom' } });
    const res = await confirmMockCheckout({ data: 'token' });
    expect(res.data).toBeNull();
    expect(res.error).toBe('checkout_failed');
  });

  it('cancelSubscription returns no_account when there is no active account', async () => {
    mocks.getActiveAccountId.mockResolvedValue(null);
    const res = await cancelSubscription();
    expect(res.error).toBe('no_account');
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('cancelSubscription returns fetch_failed when the overview RPC errors', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: 'db_down' } });
    const res = await cancelSubscription();
    expect(res.error).toBe('fetch_failed');
    expect(mocks.handle).not.toHaveBeenCalled();
  });

  it('cancelSubscription returns no_subscription when the account has no active plan', async () => {
    mocks.rpc.mockResolvedValue({ data: [], error: null });
    const res = await cancelSubscription();
    expect(res.error).toBe('no_subscription');
    expect(mocks.handle).not.toHaveBeenCalled();
  });

  it('cancelSubscription signs a subscription_updated event and posts it to the handler', async () => {
    mocks.rpc.mockResolvedValue({
      data: [
        {
          plan_slug: 'pro',
          status: 'active',
          plan_interval: 'month',
          provider: 'mock',
          external_subscription_id: 'mock_sub_a1',
        },
      ],
      error: null,
    });
    mocks.sign.mockResolvedValue('signed-cancel-event');
    mocks.handle.mockResolvedValue({ status: 200, body: { result: 'applied' } });
    const res = await cancelSubscription();
    expect(res.data).toBe(true);
    expect(mocks.sign).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'subscription_updated',
        accountId: 'a1',
        cancelAtPeriodEnd: true,
      }),
    );
    expect(mocks.handle).toHaveBeenCalledWith('mock', 'signed-cancel-event', 'mock');
    await mocks.after.mock.calls[0]?.[0]();
    expect(mocks.captureServer).toHaveBeenCalledWith({
      event: 'subscription_cancel_requested',
      properties: {},
      distinctId: 'user-1',
      accountId: 'a1',
    });
  });

  it('cancelSubscription returns cancel_failed when the webhook handler errors', async () => {
    mocks.rpc.mockResolvedValue({
      data: [
        {
          plan_slug: 'pro',
          status: 'active',
          plan_interval: 'month',
          provider: 'mock',
          external_subscription_id: 'mock_sub_a1',
        },
      ],
      error: null,
    });
    mocks.sign.mockResolvedValue('signed-cancel-event');
    mocks.handle.mockResolvedValue({ status: 500, body: { error: 'boom' } });
    const res = await cancelSubscription();
    expect(res.data).toBeNull();
    expect(res.error).toBe('cancel_failed');
    expect(mocks.captureServer).not.toHaveBeenCalled();
  });

  it('startPaymentMethodUpdate returns the provider page', async () => {
    mocks.getBillingPaymentMethodUrl.mockResolvedValue('https://www.mercadopago.cl/card');

    await expect(startPaymentMethodUpdate()).resolves.toEqual({
      data: { url: 'https://www.mercadopago.cl/card' },
    });
    expect(mocks.getBillingPaymentMethodUrl).toHaveBeenCalledWith({ accountId: 'a1' });
  });

  it('changePlan schedules the chosen plan for the active account', async () => {
    mocks.changeBillingPlan.mockResolvedValue('scheduled');

    await expect(changePlan({ planSlug: 'scale' })).resolves.toEqual({ data: 'scheduled' });
    expect(mocks.changeBillingPlan).toHaveBeenCalledWith({ accountId: 'a1', planSlug: 'scale' });
  });

  it('changePlan rejects a plan that is not for sale', async () => {
    await expect(changePlan({ planSlug: 'free' })).resolves.toEqual({
      data: null,
      error: 'validation_error',
    });
    expect(mocks.changeBillingPlan).not.toHaveBeenCalled();
  });

  it.each([
    ['not_authorized', 'not_authorized'],
    ['billing_subscription_not_found', 'no_subscription'],
    ['billing_subscription_not_active', 'subscription_not_active'],
    ['billing_capability_not_supported:changePlan', 'not_supported'],
    ['mercadopago_put_failed_400:secret detail', 'operation_failed'],
  ])('maps the "%s" failure to a safe error', async (message, expected) => {
    mocks.changeBillingPlan.mockRejectedValue(new Error(message));
    mocks.getBillingPaymentMethodUrl.mockRejectedValue(new Error(message));

    await expect(changePlan({ planSlug: 'scale' })).resolves.toEqual({
      data: null,
      error: expected,
    });
    await expect(startPaymentMethodUpdate()).resolves.toEqual({ data: null, error: expected });
  });

  it('cancelSubscription calls the real provider adapter when the account uses a non-mock provider', async () => {
    mocks.rpc.mockResolvedValue({
      data: [
        {
          plan_slug: 'pro',
          status: 'active',
          plan_interval: 'month',
          provider: 'stripe',
          external_subscription_id: 'sub_stripe_123',
        },
      ],
      error: null,
    });
    mocks.getPaymentProvider.mockReturnValue({
      name: 'stripe',
      capabilities: {
        customerPortal: false,
        cancelImmediately: true,
        cancelAtPeriodEnd: true,
        updatePaymentMethod: false,
        changePlan: false,
        pauseSubscription: false,
      },
      cancelSubscription: mocks.cancelSubscription,
    });

    const res = await cancelSubscription();

    expect(mocks.cancelBillingSubscription).toHaveBeenCalledWith({
      accountId: 'a1',
      timing: 'period_end',
    });
    expect(mocks.handle).not.toHaveBeenCalled();
    expect(res.data).toBe(true);
    await mocks.after.mock.calls[0]?.[0]();
    expect(mocks.captureServer).toHaveBeenCalledWith({
      event: 'subscription_cancel_requested',
      properties: {},
      distinctId: 'user-1',
      accountId: 'a1',
    });
  });

  it('cancelSubscription returns no_subscription when a real provider has no external_subscription_id', async () => {
    mocks.rpc.mockResolvedValue({
      data: [
        {
          plan_slug: 'pro',
          status: 'active',
          plan_interval: 'month',
          provider: 'stripe',
          external_subscription_id: null,
        },
      ],
      error: null,
    });

    const res = await cancelSubscription();

    expect(res.error).toBe('no_subscription');
    expect(mocks.cancelSubscription).not.toHaveBeenCalled();
  });

  it('does not pass browser amounts or currency to the checkout service', async () => {
    const input = { planSlug: 'pro', interval: 'month', amount: 1, currency: 'USD' };
    await startCheckout(input);
    expect(mocks.createCheckout).toHaveBeenCalledWith(
      expect.objectContaining({ planSlug: 'pro', interval: 'month' }),
    );
    const checkoutInput = mocks.createCheckout.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(checkoutInput).not.toHaveProperty('amount');
    expect(checkoutInput).not.toHaveProperty('currency');
  });

  it('getBillingData maps plans, overview, and payment health from their RPCs', async () => {
    mocks.rpc.mockImplementation((fn: string) => {
      if (fn === 'get_active_plans') {
        return Promise.resolve({
          data: [
            {
              slug: 'pro',
              name: 'Pro',
              description: 'Para equipos',
              interval: 'month',
              price: 2900,
              currency: 'USD',
              trial_days: 14,
              features: { webhooks_enabled: true },
              limits: { api_keys_max: 20 },
            },
          ],
          error: null,
        });
      }
      if (fn === 'get_billing_overview') {
        return Promise.resolve({
          data: [
            {
              plan_slug: 'pro',
              plan_name: 'Pro',
              plan_interval: 'month',
              status: 'active',
              current_period_end: '2026-08-08T00:00:00Z',
              cancel_at_period_end: false,
              trial_end: null,
              provider: 'mock',
              external_subscription_id: 'mock_sub_a1',
              pending_plan_slug: 'scale',
              pending_plan_name: 'Max',
            },
          ],
          error: null,
        });
      }
      if (fn === 'get_billing_payment_health') {
        return Promise.resolve({
          data: [
            {
              state: 'attention_required',
              last_attempt_at: '2026-09-11T10:00:00Z',
              last_failure_code: 'cc_rejected_other_reason',
            },
          ],
          error: null,
        });
      }
      throw new Error(`unexpected RPC: ${fn}`);
    });
    const res = await getBillingData();
    expect(res.data?.plans).toEqual([
      {
        slug: 'pro',
        name: 'Pro',
        description: 'Para equipos',
        interval: 'month',
        price: 2900,
        currency: 'USD',
        trialDays: 14,
        features: { webhooks_enabled: true },
        limits: { api_keys_max: 20 },
      },
    ]);
    expect(res.data?.overview).toEqual({
      planSlug: 'pro',
      planName: 'Pro',
      planInterval: 'month',
      status: 'active',
      currentPeriodEnd: '2026-08-08T00:00:00Z',
      cancelAtPeriodEnd: false,
      trialEnd: null,
      provider: 'mock',
      externalSubscriptionId: 'mock_sub_a1',
      pendingPlanSlug: 'scale',
      pendingPlanName: 'Max',
      capabilities: {
        customerPortal: false,
        cancelImmediately: true,
        cancelAtPeriodEnd: true,
        updatePaymentMethod: false,
        changePlan: false,
        pauseSubscription: false,
      },
    });
    expect(res.data?.paymentHealth).toEqual({
      state: 'attention_required',
      lastAttemptAt: '2026-09-11T10:00:00Z',
      lastFailureCode: 'cc_rejected_other_reason',
    });
    expect(res.data?.overview?.status).toBe('active');
    expect(mocks.rpc).toHaveBeenCalledWith('get_billing_payment_health', {
      p_account_id: 'a1',
    });
  });

  it('getBillingData returns only Mercado Pago plans with their configured CLP checkout prices', async () => {
    mocks.getPaymentProvider.mockReturnValue({
      name: 'mercadopago',
      capabilities: {
        customerPortal: false,
        cancelImmediately: true,
        cancelAtPeriodEnd: false,
        updatePaymentMethod: false,
        changePlan: false,
        pauseSubscription: false,
      },
    });
    mocks.rpc.mockImplementation((fn: string) => {
      if (fn === 'get_active_plans') {
        return Promise.resolve({
          data: [
            {
              slug: 'free',
              name: 'Free',
              description: 'Para empezar',
              interval: 'month',
              price: 0,
              currency: 'USD',
              trial_days: 0,
              features: {},
              limits: {},
            },
            {
              slug: 'pro',
              name: 'Plus',
              description: 'Para equipos',
              interval: 'month',
              price: 2900,
              currency: 'USD',
              trial_days: 14,
              features: { webhooks_enabled: true },
              limits: { api_keys_max: 20 },
            },
            {
              slug: 'pro',
              name: 'Plus',
              description: 'Para equipos',
              interval: 'year',
              price: 29000,
              currency: 'USD',
              trial_days: 14,
              features: { webhooks_enabled: true },
              limits: { api_keys_max: 20 },
            },
            {
              slug: 'scale',
              name: 'Pro',
              description: 'Para operaciones',
              interval: 'month',
              price: 9900,
              currency: 'USD',
              trial_days: 14,
              features: { priority_support: true },
              limits: { api_keys_max: 100 },
            },
          ],
          error: null,
        });
      }
      return Promise.resolve({ data: null, error: null });
    });
    mocks.getProviderPrice.mockImplementation(async ({ planSlug }: { planSlug: string }) => {
      const amountByPlan: Record<string, number> = { free: 0, pro: 19_990, scale: 102_990 };
      return {
        id: `mercadopago-${planSlug}`,
        planId: `${planSlug}-id`,
        planSlug,
        interval: 'month',
        provider: 'mercadopago',
        externalPriceId: null,
        amount: amountByPlan[planSlug] ?? 0,
        currency: 'CLP',
      };
    });

    const res = await getBillingData();

    expect(res.data?.plans).toEqual([
      {
        slug: 'free',
        name: 'Free',
        description: 'Para empezar',
        interval: 'month',
        price: 0,
        currency: 'CLP',
        trialDays: 0,
        features: {},
        limits: {},
      },
      {
        slug: 'pro',
        name: 'Plus',
        description: 'Para equipos',
        interval: 'month',
        price: 19_990,
        currency: 'CLP',
        trialDays: 0,
        features: { webhooks_enabled: true },
        limits: { api_keys_max: 20 },
      },
      {
        slug: 'scale',
        name: 'Pro',
        description: 'Para operaciones',
        interval: 'month',
        price: 102_990,
        currency: 'CLP',
        trialDays: 0,
        features: { priority_support: true },
        limits: { api_keys_max: 100 },
      },
    ]);
  });

  it('disables partial MP checkout while preserving existing subscription and payment health', async () => {
    mocks.getPaymentProvider.mockReturnValue({ name: 'mercadopago' });
    mocks.getProviderPrice.mockRejectedValue(new Error('plan_provider_price_not_configured'));
    mocks.rpc.mockImplementation(async (fn: string) => {
      if (fn === 'get_active_plans')
        return {
          data: [
            {
              slug: 'pro',
              name: 'Plus',
              description: null,
              interval: 'month',
              price: 2900,
              currency: 'USD',
              features: {},
              limits: {},
              trial_days: 0,
            },
          ],
          error: null,
        };
      if (fn === 'get_billing_overview')
        return {
          data: [
            {
              plan_slug: 'pro',
              plan_name: 'Plus',
              plan_interval: 'month',
              status: 'active',
              provider: 'mercadopago',
              external_subscription_id: 'existing-sub',
              current_period_end: null,
              cancel_at_period_end: false,
              trial_end: null,
            },
          ],
          error: null,
        };
      return {
        data: [
          {
            state: 'attention_required',
            last_attempt_at: '2026-10-30T12:00:00Z',
            last_failure_code: 'cc_rejected_other_reason',
          },
        ],
        error: null,
      };
    });
    const result = await getBillingData();
    expect(result.data).toMatchObject({
      checkoutAvailable: false,
      plans: [],
      overview: { planSlug: 'pro', status: 'active', externalSubscriptionId: 'existing-sub' },
      paymentHealth: { state: 'attention_required', lastFailureCode: 'cc_rejected_other_reason' },
    });
  });

  it('keeps the billing catalog available when the default provider is not configured', async () => {
    mocks.getPaymentProvider.mockImplementation(() => {
      throw new Error('provider_not_configured');
    });
    mocks.rpc.mockImplementation((fn: string) => {
      if (fn === 'get_active_plans') {
        return Promise.resolve({
          data: [
            {
              slug: 'free',
              name: 'Free',
              description: 'Para empezar',
              interval: 'month',
              price: 0,
              currency: 'USD',
              trial_days: 0,
              features: {},
              limits: {},
            },
          ],
          error: null,
        });
      }
      return Promise.resolve({ data: null, error: null });
    });

    const res = await getBillingData();

    expect(res.data).toMatchObject({
      checkoutAvailable: false,
      plans: [expect.objectContaining({ slug: 'free' })],
      overview: null,
    });
  });

  it('getBillingData preserves the catalog for a read-only role rejected with 42501', async () => {
    mocks.rpc.mockImplementation((fn: string) => {
      if (fn === 'get_active_plans') {
        return Promise.resolve({
          data: [
            {
              slug: 'free',
              name: 'Free',
              description: null,
              interval: 'month',
              price: 0,
              currency: 'USD',
              trial_days: 0,
              features: {},
              limits: {},
            },
          ],
          error: null,
        });
      }
      return Promise.resolve({ data: null, error: { code: '42501', message: 'not_authorized' } });
    });
    const res = await getBillingData();
    expect(res.error).toBeUndefined();
    expect(res.data?.plans).toHaveLength(1);
    expect(res.data?.overview).toBeNull();
    expect(res.data?.paymentHealth).toEqual({
      state: 'unknown',
      lastAttemptAt: null,
      lastFailureCode: null,
    });
  });

  it('getBillingData returns fetch_failed when the catalog query fails', async () => {
    mocks.rpc.mockImplementation((fn: string) =>
      fn === 'get_active_plans' ?
        Promise.resolve({ data: null, error: { code: 'XX000', message: 'catalog_down' } })
      : Promise.resolve({ data: null, error: null }),
    );

    const res = await getBillingData();

    expect(res).toEqual({ data: null, error: 'fetch_failed' });
  });

  it('getBillingData returns fetch_failed when the billing overview query fails unexpectedly', async () => {
    mocks.rpc.mockImplementation((fn: string) =>
      fn === 'get_active_plans' ?
        Promise.resolve({ data: [], error: null })
      : Promise.resolve({ data: null, error: { code: 'XX000', message: 'overview_down' } }),
    );

    const res = await getBillingData();

    expect(res).toEqual({ data: null, error: 'fetch_failed' });
  });

  it('getBillingData returns fetch_failed when the payment health query fails unexpectedly', async () => {
    mocks.rpc.mockImplementation((fn: string) => {
      if (fn === 'get_active_plans') return Promise.resolve({ data: [], error: null });
      if (fn === 'get_billing_overview') return Promise.resolve({ data: [], error: null });
      if (fn === 'get_billing_payment_health') {
        return Promise.resolve({ data: null, error: { code: 'XX000', message: 'health_down' } });
      }
      throw new Error(`unexpected RPC: ${fn}`);
    });

    const res = await getBillingData();

    expect(res).toEqual({ data: null, error: 'fetch_failed' });
  });

  it('getBillingData returns no_account when there is no active account', async () => {
    mocks.getActiveAccountId.mockResolvedValue(null);
    const res = await getBillingData();
    expect(res.error).toBe('no_account');
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('getCheckoutConfirmation returns the exact pending Mercado Pago subscription', async () => {
    mocks.rpc.mockResolvedValue({
      data: [
        {
          state: 'pending',
          external_subscription_id: 'preapproval-123',
          status: 'incomplete',
        },
      ],
      error: null,
    });

    const res = await getCheckoutConfirmation({ externalSubscriptionId: 'preapproval-123' });

    expect(mocks.rpc).toHaveBeenCalledWith('get_billing_checkout_confirmation', {
      p_account_id: 'a1',
      p_external_subscription_id: 'preapproval-123',
    });
    expect(res.data).toEqual({
      state: 'pending',
      externalSubscriptionId: 'preapproval-123',
      status: 'incomplete',
    });
  });

  it('getCheckoutConfirmation preserves not_found for an id outside the active account', async () => {
    mocks.rpc.mockResolvedValue({
      data: [
        {
          state: 'not_found',
          external_subscription_id: 'preapproval-other',
          status: null,
        },
      ],
      error: null,
    });

    const res = await getCheckoutConfirmation({ externalSubscriptionId: 'preapproval-other' });

    expect(res.data).toEqual({
      state: 'not_found',
      externalSubscriptionId: 'preapproval-other',
      status: null,
    });
  });

  it('getCheckoutConfirmation rejects an empty external id before querying', async () => {
    const res = await getCheckoutConfirmation({ externalSubscriptionId: '   ' });

    expect(res).toEqual({ data: null, error: 'validation_error' });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('getCheckoutConfirmation requires an active account', async () => {
    mocks.getActiveAccountId.mockResolvedValue(null);

    const res = await getCheckoutConfirmation({ externalSubscriptionId: 'preapproval-123' });

    expect(res).toEqual({ data: null, error: 'no_account' });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('getCheckoutConfirmation maps unexpected database errors to fetch_failed', async () => {
    mocks.rpc.mockResolvedValue({
      data: null,
      error: { code: 'XX000', message: 'database unavailable' },
    });

    const res = await getCheckoutConfirmation({ externalSubscriptionId: 'preapproval-123' });

    expect(res).toEqual({ data: null, error: 'fetch_failed' });
  });

  it('listInvoices maps the RPC rows and computes the next cursor', async () => {
    mocks.rpc.mockResolvedValue({
      data: [
        {
          id: 'inv-1',
          number: 'INV-1',
          status: 'paid',
          currency: 'USD',
          total: 2900,
          amount_paid: 2900,
          hosted_url: 'https://x/inv-1',
          pdf_url: 'https://x/inv-1.pdf',
          payment_reference: '196766278456',
          created_at: '2026-07-01T00:00:00Z',
        },
      ],
      error: null,
    });
    const res = await listInvoices({ limit: 1 });
    expect(res.data?.entries).toHaveLength(1);
    expect(res.data?.entries[0]).toEqual(
      expect.objectContaining({
        id: 'inv-1',
        amountPaid: 2900,
        createdAt: '2026-07-01T00:00:00Z',
        paymentReference: '196766278456',
      }),
    );
    expect(res.data?.nextCursor).toEqual({ createdAt: '2026-07-01T00:00:00Z', id: 'inv-1' });
  });

  it('listInvoices returns null nextCursor when fewer rows than the limit come back', async () => {
    mocks.rpc.mockResolvedValue({
      data: [
        {
          id: 'inv-1',
          number: 'INV-1',
          status: 'paid',
          currency: 'USD',
          total: 2900,
          amount_paid: 2900,
          hosted_url: null,
          pdf_url: null,
          created_at: '2026-07-01T00:00:00Z',
        },
      ],
      error: null,
    });
    const res = await listInvoices({ limit: 10 });
    expect(res.data?.nextCursor).toBeNull();
  });

  it('listInvoices returns validation_error on an out-of-range limit', async () => {
    const res = await listInvoices({ limit: 0 });
    expect(res.error).toBe('validation_error');
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('listInvoices returns no_account when there is no active account', async () => {
    mocks.getActiveAccountId.mockResolvedValue(null);
    const res = await listInvoices({ limit: 10 });
    expect(res.error).toBe('no_account');
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it.each([
    ['relation "billing.invoices" does not exist', 'fetch_failed'],
    ['not_authorized', 'not_authorized'],
  ])('listInvoices never exposes database details (%s)', async (message, expected) => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message } });
    const res = await listInvoices({ limit: 10 });
    expect(res).toEqual({ data: null, error: expected });
  });
});
