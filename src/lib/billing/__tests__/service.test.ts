import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireAccountRole: vi.fn(),
  rpc: vi.fn(),
  adminRpc: vi.fn(),
  createCheckout: vi.fn(),
  cancelSubscription: vi.fn(),
  getSubscriptionSnapshot: vi.fn(),
  reduceBillingEvent: vi.fn(),
  getPaymentMethodUpdateUrl: vi.fn(),
  changePlan: vi.fn(),
  getPaymentProvider: vi.fn(),
  getProviderPrice: vi.fn(),
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock('@/lib/active-account', () => ({ requireAccountRole: mocks.requireAccountRole }));
vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn().mockResolvedValue({ rpc: mocks.rpc }),
}));
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: vi.fn(() => ({ rpc: mocks.adminRpc })),
}));
vi.mock('@/lib/logger', () => ({ logger: mocks.logger }));
vi.mock('../catalog', () => ({ getProviderPrice: mocks.getProviderPrice }));
vi.mock('../reducer', () => ({ reduceBillingEvent: mocks.reduceBillingEvent }));
vi.mock('../registry', () => ({ getPaymentProvider: mocks.getPaymentProvider }));

import {
  cancelBillingSubscription,
  changeBillingPlan,
  getBillingPaymentMethodUrl,
  startBillingCheckout,
} from '../service';

const input = {
  accountId: 'account-1',
  customerEmail: 'owner@example.com',
  planSlug: 'pro',
  interval: 'month' as const,
  successUrl: 'https://app.example.com/success',
  cancelUrl: 'https://app.example.com/cancel',
};

describe('BillingService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireAccountRole.mockImplementation(async () => {});
    mocks.rpc.mockResolvedValue({ data: [], error: null });
    mocks.adminRpc.mockResolvedValue({ data: 'applied', error: null });
    mocks.reduceBillingEvent.mockResolvedValue({ status: 'applied' });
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
  });

  it('checks current ownership before starting checkout', async () => {
    mocks.requireAccountRole.mockRejectedValue(new Error('not_authorized'));

    await expect(startBillingCheckout(input)).rejects.toThrow('not_authorized');
    expect(mocks.requireAccountRole).toHaveBeenCalledWith('account-1', ['owner']);
    expect(mocks.createCheckout).not.toHaveBeenCalled();
  });

  it('checks current ownership before cancelling at the provider', async () => {
    mocks.requireAccountRole.mockRejectedValue(new Error('not_authorized'));

    await expect(
      cancelBillingSubscription({ accountId: 'account-1', timing: 'period_end' }),
    ).rejects.toThrow('not_authorized');
    expect(mocks.requireAccountRole).toHaveBeenCalledWith('account-1', ['owner']);
    expect(mocks.cancelSubscription).not.toHaveBeenCalled();
  });

  it.each(['trialing', 'active', 'past_due', 'paused'] as const)(
    'rejects checkout when a paid subscription is %s',
    async (status) => {
      mocks.rpc.mockResolvedValue({ data: [{ plan_slug: 'pro', status }], error: null });

      await expect(startBillingCheckout(input)).rejects.toThrow('active_paid_subscription_exists');
      expect(mocks.createCheckout).not.toHaveBeenCalled();
    },
  );

  it('allows checkout from free when no paid subscription blocks it', async () => {
    mocks.rpc.mockResolvedValue({ data: [{ plan_slug: 'free', status: 'active' }], error: null });
    mocks.createCheckout.mockResolvedValue({ url: 'https://checkout.example.com' });

    await expect(startBillingCheckout(input)).resolves.toEqual({
      kind: 'redirect',
      url: 'https://checkout.example.com',
      intentId: expect.any(String),
    });
    expect(mocks.createCheckout).toHaveBeenCalledWith(input);
  });

  it('surfaces an overview lookup failure before invoking checkout', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { code: 'overview_unavailable' } });

    await expect(startBillingCheckout(input)).rejects.toThrow(
      'billing_overview_failed:overview_unavailable',
    );
    expect(mocks.createCheckout).not.toHaveBeenCalled();
  });

  it('reserves before creating and atomically attaches the Mercado Pago preapproval', async () => {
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
      cancelSubscription: mocks.cancelSubscription,
    });
    mocks.createCheckout.mockResolvedValue({
      url: 'https://www.mercadopago.com/checkout',
      externalSubscriptionId: 'preapproval-123',
    });
    mocks.getProviderPrice.mockResolvedValue({
      id: 'provider-price-1',
      planId: 'plan-123',
      planSlug: 'pro',
      interval: 'month',
      provider: 'mercadopago',
      externalPriceId: null,
      amount: 29_900,
      currency: 'CLP',
    });
    mocks.adminRpc.mockImplementation((fn: string) => {
      if (fn === 'reserve_billing_checkout') {
        return Promise.resolve({
          data: [{ action: 'create', intent_id: 'intent-123', url: null }],
          error: null,
        });
      }
      return Promise.resolve({ data: 'applied', error: null });
    });

    await expect(startBillingCheckout({ ...input, provider: 'mercadopago' })).resolves.toEqual({
      kind: 'redirect',
      url: 'https://www.mercadopago.com/checkout',
      intentId: 'intent-123',
    });

    expect(mocks.getProviderPrice).toHaveBeenCalledWith({
      planSlug: 'pro',
      interval: 'month',
      provider: 'mercadopago',
      currency: 'CLP',
    });
    expect(mocks.adminRpc).toHaveBeenCalledWith('reserve_billing_checkout', {
      p_account_id: 'account-1',
      p_plan_id: 'plan-123',
      p_provider: 'mercadopago',
    });
    expect(mocks.createCheckout).toHaveBeenCalledWith({
      ...input,
      provider: 'mercadopago',
      externalReference: 'intent-123',
    });
    expect(mocks.adminRpc).toHaveBeenCalledWith('attach_billing_checkout_remote', {
      p_intent_id: 'intent-123',
      p_external_subscription_id: 'preapproval-123',
      p_checkout_url: 'https://www.mercadopago.com/checkout',
    });
    expect(mocks.adminRpc.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.createCheckout.mock.invocationCallOrder[0] ?? Number.MAX_SAFE_INTEGER,
    );
  });

  it('reports the database guard as an existing paid subscription', async () => {
    mocks.getPaymentProvider.mockReturnValue({
      name: 'mercadopago',
      capabilities: {},
      createCheckout: mocks.createCheckout,
    });
    mocks.getProviderPrice.mockResolvedValue({ planId: 'plan-123' });
    mocks.adminRpc.mockResolvedValue({
      data: null,
      error: { code: 'P0001', message: 'active_paid_subscription_exists' },
    });

    await expect(startBillingCheckout({ ...input, provider: 'mercadopago' })).rejects.toThrow(
      /^active_paid_subscription_exists$/,
    );
    expect(mocks.createCheckout).not.toHaveBeenCalled();
  });

  it('resumes a pending Mercado Pago intent without a second remote POST', async () => {
    mocks.getPaymentProvider.mockReturnValue({
      name: 'mercadopago',
      capabilities: {},
      createCheckout: mocks.createCheckout,
    });
    mocks.getProviderPrice.mockResolvedValue({ planId: 'plan-123' });
    mocks.adminRpc.mockResolvedValue({
      data: [
        {
          action: 'resume',
          intent_id: 'intent-123',
          url: 'https://www.mercadopago.com/resume',
        },
      ],
      error: null,
    });

    await expect(startBillingCheckout({ ...input, provider: 'mercadopago' })).resolves.toEqual({
      kind: 'redirect',
      url: 'https://www.mercadopago.com/resume',
      intentId: 'intent-123',
    });
    expect(mocks.createCheckout).not.toHaveBeenCalled();
  });

  it.each(['processing', 'needs_review'] as const)(
    'returns %s without invoking Mercado Pago',
    async (action) => {
      mocks.getPaymentProvider.mockReturnValue({
        name: 'mercadopago',
        capabilities: {},
        createCheckout: mocks.createCheckout,
      });
      mocks.getProviderPrice.mockResolvedValue({ planId: 'plan-123' });
      mocks.adminRpc.mockResolvedValue({
        data: [{ action, intent_id: 'intent-123', url: null }],
        error: null,
      });

      await expect(startBillingCheckout({ ...input, provider: 'mercadopago' })).resolves.toEqual({
        kind: action,
        intentId: 'intent-123',
      });
      expect(mocks.createCheckout).not.toHaveBeenCalled();
    },
  );

  it('allows only the reservation winner to call Mercado Pago concurrently', async () => {
    mocks.getPaymentProvider.mockReturnValue({
      name: 'mercadopago',
      capabilities: {},
      createCheckout: mocks.createCheckout,
    });
    mocks.getProviderPrice.mockResolvedValue({ planId: 'plan-123' });
    let reservations = 0;
    mocks.adminRpc.mockImplementation((fn: string) => {
      if (fn === 'reserve_billing_checkout') {
        reservations += 1;
        return Promise.resolve({
          data: [
            {
              action: reservations === 1 ? 'create' : 'processing',
              intent_id: 'intent-shared',
              url: null,
            },
          ],
          error: null,
        });
      }
      return Promise.resolve({ data: 'attached', error: null });
    });
    mocks.createCheckout.mockResolvedValue({
      url: 'https://www.mercadopago.com/checkout',
      externalSubscriptionId: 'preapproval-shared',
    });

    const results = await Promise.all([
      startBillingCheckout({ ...input, provider: 'mercadopago' }),
      startBillingCheckout({ ...input, provider: 'mercadopago' }),
    ]);

    expect(mocks.createCheckout).toHaveBeenCalledTimes(1);
    expect(results).toContainEqual({
      kind: 'processing',
      intentId: 'intent-shared',
    });
    expect(results).toContainEqual({
      kind: 'redirect',
      intentId: 'intent-shared',
      url: 'https://www.mercadopago.com/checkout',
    });
  });

  it('marks a deterministic provider rejection failed', async () => {
    mocks.getPaymentProvider.mockReturnValue({
      name: 'mercadopago',
      capabilities: {},
      createCheckout: mocks.createCheckout,
    });
    mocks.getProviderPrice.mockResolvedValue({ planId: 'plan-123' });
    mocks.adminRpc
      .mockResolvedValueOnce({
        data: [{ action: 'create', intent_id: 'intent-123', url: null }],
        error: null,
      })
      .mockResolvedValueOnce({ data: 'failed', error: null });
    mocks.createCheckout.mockRejectedValue(new Error('mercadopago_post_failed_400:bad request'));

    await expect(startBillingCheckout({ ...input, provider: 'mercadopago' })).rejects.toThrow(
      'mercadopago_post_failed_400',
    );
    expect(mocks.adminRpc).toHaveBeenLastCalledWith('mark_billing_checkout_failed', {
      p_intent_id: 'intent-123',
      p_failure_code: 'provider_rejected',
      p_outcome_unknown: false,
    });
  });

  it.each([
    new DOMException('timed out', 'TimeoutError'),
    new TypeError('fetch failed'),
    new Error('mercadopago_post_failed_503:unavailable'),
    new SyntaxError('truncated successful response'),
  ])('keeps an unknown remote outcome for review without retrying', async (remoteError) => {
    mocks.getPaymentProvider.mockReturnValue({
      name: 'mercadopago',
      capabilities: {},
      createCheckout: mocks.createCheckout,
      cancelSubscription: mocks.cancelSubscription,
    });
    mocks.getProviderPrice.mockResolvedValue({ planId: 'plan-123' });
    mocks.adminRpc
      .mockResolvedValueOnce({
        data: [{ action: 'create', intent_id: 'intent-123', url: null }],
        error: null,
      })
      .mockResolvedValueOnce({ data: 'needs_review', error: null });
    mocks.createCheckout.mockRejectedValue(remoteError);

    await expect(startBillingCheckout({ ...input, provider: 'mercadopago' })).resolves.toEqual({
      kind: 'needs_review',
      intentId: 'intent-123',
    });
    expect(mocks.adminRpc).toHaveBeenLastCalledWith('mark_billing_checkout_failed', {
      p_intent_id: 'intent-123',
      p_failure_code: 'provider_outcome_unknown',
      p_outcome_unknown: true,
    });
    expect(mocks.cancelSubscription).not.toHaveBeenCalled();
  });

  it('retains checkout behavior when a provider returns no subscription identifier', async () => {
    mocks.createCheckout.mockResolvedValue({ url: 'https://checkout.example.com' });

    await expect(startBillingCheckout(input)).resolves.toEqual({
      kind: 'redirect',
      url: 'https://checkout.example.com',
      intentId: expect.any(String),
    });

    expect(mocks.getProviderPrice).not.toHaveBeenCalled();
    expect(mocks.adminRpc).not.toHaveBeenCalled();
  });

  it('keeps a known remote preapproval recoverable when local attach fails', async () => {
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
      cancelSubscription: mocks.cancelSubscription,
    });
    mocks.createCheckout.mockResolvedValue({
      url: 'https://www.mercadopago.com/checkout',
      externalSubscriptionId: 'preapproval-123',
    });
    mocks.getProviderPrice.mockResolvedValue({
      id: 'provider-price-1',
      planId: 'plan-123',
      planSlug: 'pro',
      interval: 'month',
      provider: 'mercadopago',
      externalPriceId: null,
      amount: 29_900,
      currency: 'CLP',
    });
    mocks.adminRpc
      .mockResolvedValueOnce({
        data: [{ action: 'create', intent_id: 'intent-123', url: null }],
        error: null,
      })
      .mockResolvedValueOnce({ data: null, error: { code: 'attach_write_failed' } })
      .mockResolvedValueOnce({ data: 'needs_review', error: null });

    await expect(startBillingCheckout({ ...input, provider: 'mercadopago' })).resolves.toEqual({
      kind: 'needs_review',
      intentId: 'intent-123',
    });

    expect(mocks.adminRpc).toHaveBeenLastCalledWith('mark_billing_checkout_failed', {
      p_intent_id: 'intent-123',
      p_failure_code: 'remote_created_local_attach_failed',
      p_outcome_unknown: true,
    });
    expect(mocks.cancelSubscription).not.toHaveBeenCalled();
  });

  it('rejects cancellation when there is no provider subscription to cancel', async () => {
    mocks.rpc.mockResolvedValue({ data: [], error: null });

    await expect(
      cancelBillingSubscription({ accountId: 'account-1', timing: 'immediate' }),
    ).rejects.toThrow('billing_subscription_not_found');
  });

  it('checks the provider capability before cancellation', async () => {
    mocks.rpc.mockResolvedValue({
      data: [{ provider: 'mercadopago', external_subscription_id: 'preapproval-1' }],
      error: null,
    });
    mocks.getPaymentProvider.mockReturnValue({
      capabilities: {
        customerPortal: false,
        cancelImmediately: true,
        cancelAtPeriodEnd: false,
        updatePaymentMethod: false,
        changePlan: false,
        pauseSubscription: false,
      },
    });

    await expect(
      cancelBillingSubscription({ accountId: 'account-1', timing: 'period_end' }),
    ).rejects.toThrow('billing_capability_not_supported:cancelAtPeriodEnd');
  });

  it('rejects an advertised cancellation capability without an adapter operation', async () => {
    mocks.rpc.mockResolvedValue({
      data: [{ provider: 'mock', external_subscription_id: 'sub-1' }],
      error: null,
    });
    mocks.getPaymentProvider.mockReturnValue({
      capabilities: {
        customerPortal: false,
        cancelImmediately: true,
        cancelAtPeriodEnd: true,
        updatePaymentMethod: false,
        changePlan: false,
        pauseSubscription: false,
      },
    });

    await expect(
      cancelBillingSubscription({ accountId: 'account-1', timing: 'immediate' }),
    ).rejects.toThrow('billing_capability_not_supported:cancelImmediately');
  });

  it('delegates an immediate cancellation to the configured provider', async () => {
    mocks.rpc.mockResolvedValue({
      data: [{ provider: 'mock', external_subscription_id: 'sub-1' }],
      error: null,
    });
    mocks.cancelSubscription.mockImplementation(async () => {});

    await expect(
      cancelBillingSubscription({ accountId: 'account-1', timing: 'immediate' }),
    ).resolves.toBeUndefined();
    expect(mocks.cancelSubscription).toHaveBeenCalledWith({
      externalSubscriptionId: 'sub-1',
      timing: 'immediate',
    });
  });

  describe('immediate Mercado Pago cancellation', () => {
    const cancel = { accountId: 'account-1', timing: 'immediate' as const };

    beforeEach(() => {
      mocks.rpc.mockResolvedValue({
        data: [
          {
            provider: 'mercadopago',
            external_subscription_id: 'preapproval-1',
            status: 'active',
          },
        ],
        error: null,
      });
      mocks.cancelSubscription.mockImplementation(async () => {});
      mocks.getPaymentProvider.mockReturnValue({
        name: 'mercadopago',
        capabilities: { cancelImmediately: true, cancelAtPeriodEnd: false },
        cancelSubscription: mocks.cancelSubscription,
      });
    });

    it('records the confirmed cancellation without waiting for the notice', async () => {
      await cancelBillingSubscription(cancel);

      expect(mocks.reduceBillingEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'subscription_canceled',
          provider: 'mercadopago',
          accountId: 'account-1',
          externalSubscriptionId: 'preapproval-1',
          externalEventId: 'iroko:canceled:preapproval-1',
        }),
      );
    });

    it('keeps the cancellation successful when it cannot be recorded', async () => {
      mocks.reduceBillingEvent.mockRejectedValue(new Error('billing_write_failed'));

      await expect(cancelBillingSubscription(cancel)).resolves.toBeUndefined();
      expect(mocks.logger.error).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'billing.cancel.record_failed' }),
        expect.any(String),
      );
    });

    it('records nothing when the provider does not confirm', async () => {
      mocks.cancelSubscription.mockRejectedValue(new Error('mercadopago_put_failed_500'));

      await expect(cancelBillingSubscription(cancel)).rejects.toThrow('mercadopago_put_failed_500');
      expect(mocks.reduceBillingEvent).not.toHaveBeenCalled();
    });

    it('accepts repeating a cancellation that already happened', async () => {
      mocks.rpc.mockResolvedValue({
        data: [
          {
            provider: 'mercadopago',
            external_subscription_id: 'preapproval-1',
            status: 'canceled',
          },
        ],
        error: null,
      });

      await expect(cancelBillingSubscription(cancel)).resolves.toBeUndefined();
      expect(mocks.cancelSubscription).not.toHaveBeenCalled();
    });
  });

  describe('replacing an abandoned Mercado Pago checkout', () => {
    const steps: string[] = [];

    beforeEach(() => {
      steps.length = 0;
      let reservations = 0;
      mocks.getProviderPrice.mockResolvedValue({ planId: 'plan-scale' });
      mocks.adminRpc.mockImplementation(async (name: string) => {
        steps.push(name);
        if (name !== 'reserve_billing_checkout') return { data: 'attached', error: null };
        reservations += 1;
        const row =
          reservations === 1 ?
            {
              action: 'replace',
              intent_id: 'intent-old',
              url: null,
              external_subscription_id: 'preapproval-old',
            }
          : { action: 'create', intent_id: 'intent-new', url: null };
        return { data: [row], error: null };
      });
      mocks.getSubscriptionSnapshot.mockResolvedValue({ status: 'incomplete' });
      mocks.cancelSubscription.mockImplementation(async () => {
        steps.push('cancel');
      });
      mocks.reduceBillingEvent.mockImplementation(async () => {
        steps.push('record');
        return { status: 'applied' };
      });
      mocks.createCheckout.mockImplementation(async () => {
        steps.push('create');
        return {
          url: 'https://www.mercadopago.cl/new',
          externalSubscriptionId: 'preapproval-new',
        };
      });
      mocks.getPaymentProvider.mockReturnValue({
        name: 'mercadopago',
        capabilities: { cancelImmediately: true },
        createCheckout: mocks.createCheckout,
        cancelSubscription: mocks.cancelSubscription,
        getSubscriptionSnapshot: mocks.getSubscriptionSnapshot,
      });
    });

    const start = () =>
      startBillingCheckout({ ...input, planSlug: 'scale', provider: 'mercadopago' });

    it('cancels the unpaid checkout before starting the new one', async () => {
      await expect(start()).resolves.toEqual({
        kind: 'redirect',
        url: 'https://www.mercadopago.cl/new',
        intentId: 'intent-new',
      });
      expect(steps).toEqual([
        'reserve_billing_checkout',
        'cancel',
        'record',
        'reserve_billing_checkout',
        'create',
        'attach_billing_checkout_remote',
      ]);
      expect(mocks.cancelSubscription).toHaveBeenCalledWith({
        externalSubscriptionId: 'preapproval-old',
        timing: 'immediate',
      });
    });

    it.each(['active', 'paused'] as const)(
      'never cancels a checkout the buyer already authorized (%s)',
      async (status) => {
        mocks.getSubscriptionSnapshot.mockResolvedValue({ status });

        await expect(start()).resolves.toEqual({ kind: 'processing', intentId: 'intent-old' });
        expect(mocks.cancelSubscription).not.toHaveBeenCalled();
        expect(mocks.createCheckout).not.toHaveBeenCalled();
        // Its notice may have been lost, so the real state is saved here.
        expect(mocks.reduceBillingEvent).toHaveBeenCalledWith(
          expect.objectContaining({
            type: 'subscription_updated',
            accountId: 'account-1',
            externalSubscriptionId: 'preapproval-old',
            status,
          }),
        );
      },
    );

    describe('when the same plan is chosen again', () => {
      const url = 'https://www.mercadopago.cl/old';

      beforeEach(() => {
        let reservations = 0;
        mocks.adminRpc.mockImplementation(async (name: string) => {
          if (name !== 'reserve_billing_checkout') return { data: 'attached', error: null };
          reservations += 1;
          const row =
            reservations === 1 ?
              {
                action: 'resume',
                intent_id: 'intent-old',
                url,
                external_subscription_id: 'preapproval-old',
              }
            : { action: 'create', intent_id: 'intent-new', url: null };
          return { data: [row], error: null };
        });
      });

      it.each([
        ['is still unpaid', () => {}],
        [
          'cannot be read',
          () => mocks.getSubscriptionSnapshot.mockRejectedValue(new Error('timeout')),
        ],
      ])('returns to the same page when the checkout %s', async (_case, arrange) => {
        arrange();

        await expect(start()).resolves.toEqual({ kind: 'redirect', url, intentId: 'intent-old' });
        expect(mocks.cancelSubscription).not.toHaveBeenCalled();
        expect(mocks.reduceBillingEvent).not.toHaveBeenCalled();
      });

      it('activates a checkout whose notice was lost', async () => {
        mocks.getSubscriptionSnapshot.mockResolvedValue({ status: 'active' });

        await expect(start()).resolves.toEqual({ kind: 'processing', intentId: 'intent-old' });
        expect(mocks.reduceBillingEvent).toHaveBeenCalledWith(
          expect.objectContaining({ type: 'subscription_updated', status: 'active' }),
        );
      });

      it('starts a new checkout when the provider had canceled the old one', async () => {
        mocks.getSubscriptionSnapshot.mockResolvedValue({ status: 'canceled' });

        await expect(start()).resolves.toMatchObject({ kind: 'redirect', intentId: 'intent-new' });
        expect(mocks.createCheckout).toHaveBeenCalledOnce();
      });
    });

    it('only records a checkout the provider had already canceled', async () => {
      mocks.getSubscriptionSnapshot.mockResolvedValue({ status: 'canceled' });

      await expect(start()).resolves.toMatchObject({ kind: 'redirect', intentId: 'intent-new' });
      expect(mocks.cancelSubscription).not.toHaveBeenCalled();
    });

    it.each([
      ['cannot be read', () => mocks.getSubscriptionSnapshot.mockResolvedValue(null)],
      ['cannot be canceled', () => mocks.cancelSubscription.mockRejectedValue(new Error('x'))],
      ['cannot be recorded', () => mocks.reduceBillingEvent.mockRejectedValue(new Error('x'))],
    ])('creates nothing when the old checkout %s', async (_case, fail) => {
      fail();

      await expect(start()).rejects.toThrow();
      expect(mocks.createCheckout).not.toHaveBeenCalled();
    });
  });

  describe('managing an active Mercado Pago subscription', () => {
    const subscription = {
      plan_slug: 'pro',
      plan_interval: 'month',
      status: 'active',
      provider: 'mercadopago',
      external_subscription_id: 'preapproval-1',
      pending_plan_slug: null as string | null,
    };
    const scalePrice = {
      planId: 'plan-scale',
      planSlug: 'scale',
      planName: 'Pro',
      amount: 102_990,
      currency: 'CLP',
    };
    const proPrice = {
      planId: 'plan-pro',
      planSlug: 'pro',
      planName: 'Plus',
      amount: 19_990,
      currency: 'CLP',
    };
    const change = { accountId: 'account-1', planSlug: 'scale' };
    const scheduled = {
      p_account_id: 'account-1',
      p_provider: 'mercadopago',
      p_external_subscription_id: 'preapproval-1',
      p_plan_id: 'plan-scale',
      p_amount: 102_990,
    };
    const cleared = {
      p_account_id: 'account-1',
      p_provider: 'mercadopago',
      p_external_subscription_id: 'preapproval-1',
    };

    beforeEach(() => {
      mocks.rpc.mockResolvedValue({ data: [subscription], error: null });
      mocks.adminRpc.mockResolvedValue({ data: 'scheduled', error: null });
      mocks.changePlan.mockImplementation(async () => {});
      mocks.getProviderPrice.mockImplementation(async ({ planSlug }: { planSlug: string }) =>
        planSlug === 'scale' ? scalePrice : proPrice,
      );
      mocks.getPaymentProvider.mockReturnValue({
        name: 'mercadopago',
        capabilities: { updatePaymentMethod: true, changePlan: true },
        getPaymentMethodUpdateUrl: mocks.getPaymentMethodUpdateUrl,
        changePlan: mocks.changePlan,
      });
    });

    it('returns the provider page where the owner changes the card', async () => {
      mocks.getPaymentMethodUpdateUrl.mockResolvedValue('https://www.mercadopago.cl/card');

      await expect(getBillingPaymentMethodUrl({ accountId: 'account-1' })).resolves.toBe(
        'https://www.mercadopago.cl/card',
      );
      expect(mocks.requireAccountRole).toHaveBeenCalledWith('account-1', ['owner']);
      expect(mocks.getPaymentMethodUpdateUrl).toHaveBeenCalledWith('preapproval-1');
    });

    it.each([
      ['card change', () => getBillingPaymentMethodUrl({ accountId: 'account-1' })],
      ['plan change', () => changeBillingPlan(change)],
    ])('refuses a %s without the owner role', async (_name, run) => {
      mocks.requireAccountRole.mockRejectedValue(new Error('not_authorized'));

      await expect(run()).rejects.toThrow('not_authorized');
      expect(mocks.rpc).not.toHaveBeenCalled();
    });

    it.each([
      ['card change', () => getBillingPaymentMethodUrl({ accountId: 'account-1' })],
      ['plan change', () => changeBillingPlan(change)],
    ])('refuses a %s while the subscription is paused', async (_name, run) => {
      mocks.rpc.mockResolvedValue({ data: [{ ...subscription, status: 'paused' }], error: null });

      await expect(run()).rejects.toThrow('billing_subscription_not_active');
      expect(mocks.changePlan).not.toHaveBeenCalled();
      expect(mocks.getPaymentMethodUpdateUrl).not.toHaveBeenCalled();
    });

    it('records the scheduled plan before changing the price at the provider', async () => {
      await expect(changeBillingPlan(change)).resolves.toBe('scheduled');

      expect(mocks.adminRpc.mock.calls).toEqual([['set_billing_pending_plan', scheduled]]);
      expect(mocks.changePlan).toHaveBeenCalledWith({
        externalSubscriptionId: 'preapproval-1',
        planName: 'Pro',
        amount: 102_990,
        currency: 'CLP',
      });
      expect(mocks.adminRpc.mock.invocationCallOrder[0]).toBeLessThan(
        mocks.changePlan.mock.invocationCallOrder[0] ?? 0,
      );
    });

    it('drops the scheduled plan when the provider rejects the change', async () => {
      mocks.changePlan.mockRejectedValue(new Error('mercadopago_put_failed_400:bad request'));

      await expect(changeBillingPlan(change)).rejects.toThrow('mercadopago_put_failed_400');
      expect(mocks.adminRpc.mock.calls).toEqual([
        ['set_billing_pending_plan', scheduled],
        ['set_billing_pending_plan', cleared],
      ]);
    });

    it('keeps the scheduled plan when the provider outcome is unknown', async () => {
      mocks.changePlan.mockRejectedValue(new TypeError('fetch failed'));

      await expect(changeBillingPlan(change)).rejects.toThrow('fetch failed');
      expect(mocks.adminRpc.mock.calls).toEqual([['set_billing_pending_plan', scheduled]]);
      expect(mocks.logger.error).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'billing.plan_change.outcome_unknown',
          accountId: 'account-1',
          reason: 'fetch failed',
        }),
        'Billing plan change outcome is unknown',
      );
    });

    it('keeps a change that was already scheduled when repeating it is rejected', async () => {
      mocks.rpc.mockResolvedValue({
        data: [{ ...subscription, pending_plan_slug: 'scale' }],
        error: null,
      });
      mocks.changePlan.mockRejectedValue(new Error('mercadopago_put_failed_429'));

      await expect(changeBillingPlan(change)).rejects.toThrow('mercadopago_put_failed_429');
      expect(mocks.adminRpc.mock.calls).toEqual([['set_billing_pending_plan', scheduled]]);
    });

    it('refuses a different plan while another change is scheduled', async () => {
      mocks.rpc.mockResolvedValue({
        data: [{ ...subscription, pending_plan_slug: 'starter' }],
        error: null,
      });

      await expect(changeBillingPlan(change)).rejects.toThrow('billing_plan_change_pending');
      expect(mocks.adminRpc).not.toHaveBeenCalled();
      expect(mocks.changePlan).not.toHaveBeenCalled();
    });

    it('restores the current price before undoing a scheduled change', async () => {
      mocks.rpc.mockResolvedValue({
        data: [{ ...subscription, pending_plan_slug: 'scale' }],
        error: null,
      });

      await expect(changeBillingPlan({ ...change, planSlug: 'pro' })).resolves.toBe('kept');
      expect(mocks.changePlan).toHaveBeenCalledWith({
        externalSubscriptionId: 'preapproval-1',
        planName: 'Plus',
        amount: 19_990,
        currency: 'CLP',
      });
      expect(mocks.adminRpc.mock.calls).toEqual([['set_billing_pending_plan', cleared]]);
      expect(mocks.changePlan.mock.invocationCallOrder[0]).toBeLessThan(
        mocks.adminRpc.mock.invocationCallOrder[0] ?? 0,
      );
    });

    it('keeps the scheduled change when the current price cannot be restored', async () => {
      mocks.rpc.mockResolvedValue({
        data: [{ ...subscription, pending_plan_slug: 'scale' }],
        error: null,
      });
      mocks.changePlan.mockRejectedValue(new Error('mercadopago_put_failed_400'));

      await expect(changeBillingPlan({ ...change, planSlug: 'pro' })).rejects.toThrow();
      expect(mocks.adminRpc).not.toHaveBeenCalled();
    });

    it('refuses to change to the plan already in use', async () => {
      await expect(changeBillingPlan({ ...change, planSlug: 'pro' })).rejects.toThrow(
        'billing_plan_unchanged',
      );
      expect(mocks.changePlan).not.toHaveBeenCalled();
    });

    it('does not touch the provider when the change cannot be recorded', async () => {
      mocks.adminRpc.mockResolvedValue({ data: null, error: { code: '08006' } });

      await expect(changeBillingPlan(change)).rejects.toThrow('billing_pending_plan_failed:08006');
      expect(mocks.changePlan).not.toHaveBeenCalled();
    });
  });

  describe('checkout trace', () => {
    beforeEach(() => {
      mocks.getPaymentProvider.mockReturnValue({
        name: 'mercadopago',
        capabilities: {},
        createCheckout: mocks.createCheckout,
      });
      mocks.getProviderPrice.mockResolvedValue({ planId: 'plan-123' });
      mocks.adminRpc.mockImplementation((fn: string) =>
        Promise.resolve(
          fn === 'reserve_billing_checkout' ?
            { data: [{ action: 'create', intent_id: 'intent-123', url: null }], error: null }
          : { data: 'attached', error: null },
        ),
      );
    });

    it('logs a started checkout with the identifiers needed to follow it', async () => {
      mocks.createCheckout.mockResolvedValue({
        url: 'https://www.mercadopago.com/checkout',
        externalSubscriptionId: 'preapproval-123',
      });

      await startBillingCheckout({ ...input, provider: 'mercadopago' });

      expect(mocks.logger.info).toHaveBeenCalledWith(
        {
          component: 'billing',
          action: 'billing.checkout.started',
          provider: 'mercadopago',
          accountId: 'account-1',
          intentId: 'intent-123',
          externalSubscriptionId: 'preapproval-123',
          planSlug: 'pro',
        },
        'Billing checkout started',
      );
      expect(JSON.stringify(mocks.logger.info.mock.calls)).not.toContain('owner@example.com');
    });

    it('logs the exact provider reason when Mercado Pago rejects the checkout', async () => {
      mocks.createCheckout.mockRejectedValue(
        new Error('mercadopago_post_failed_400:Payer and collector must be test users'),
      );

      await expect(startBillingCheckout({ ...input, provider: 'mercadopago' })).rejects.toThrow();

      expect(mocks.logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({
          component: 'billing',
          action: 'billing.checkout.rejected',
          intentId: 'intent-123',
          failureCode: 'provider_rejected',
          reason: 'mercadopago_post_failed_400:Payer and collector must be test users',
        }),
        'Billing checkout rejected by the provider',
      );
    });

    it('logs the cause when the provider outcome is unknown', async () => {
      mocks.createCheckout.mockRejectedValue(new TypeError('fetch failed'));

      await startBillingCheckout({ ...input, provider: 'mercadopago' });

      expect(mocks.logger.error).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'billing.checkout.outcome_unknown',
          intentId: 'intent-123',
          failureCode: 'provider_outcome_unknown',
          reason: 'fetch failed',
        }),
        'Billing checkout outcome is unknown',
      );
    });
  });
});
