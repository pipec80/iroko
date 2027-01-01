import { beforeEach, describe, expect, it, vi } from 'vitest';

import { appConfig } from '@/config/app.config';

const mocks = vi.hoisted(() => ({
  reduceBillingEvent: vi.fn(),
  resolvePlanByExternalPrice: vi.fn(),
  getPaymentProvider: vi.fn(),
  verifyWebhook: vi.fn(),
  adminRpc: vi.fn(),
  maybeSingle: vi.fn(),
  captureServer: vi.fn(),
  notify: vi.fn(async () => {}),
  getUserById: vi.fn(),
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
  sentryScope: {
    setTag: vi.fn(),
    setContext: vi.fn(),
  },
  captureException: vi.fn(),
}));

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: vi.fn(() => ({
    rpc: mocks.adminRpc,
    auth: { admin: { getUserById: mocks.getUserById } },
    from: vi.fn(() => ({
      select: vi.fn(() => ({
        eq: vi.fn(() => ({
          eq: vi.fn(() => ({ maybeSingle: mocks.maybeSingle })),
        })),
      })),
    })),
  })),
}));

vi.mock('../registry', () => ({
  getPaymentProvider: mocks.getPaymentProvider,
}));

vi.mock('../reducer', () => ({ reduceBillingEvent: mocks.reduceBillingEvent }));
vi.mock('../catalog', () => ({
  resolvePlanByExternalPrice: mocks.resolvePlanByExternalPrice,
}));
vi.mock('@/lib/analytics/server', () => ({ captureServer: mocks.captureServer }));
vi.mock('@/lib/notifications', () => ({ notify: mocks.notify }));
vi.mock('@/lib/logger', () => ({ logger: mocks.logger }));

vi.mock('@sentry/nextjs', () => ({
  withScope: vi.fn((callback: (scope: typeof mocks.sentryScope) => void) => {
    callback(mocks.sentryScope);
  }),
  captureException: mocks.captureException,
}));

vi.mock('@/env', () => ({
  env: {
    MOCK_BILLING_SECRET: 'test',
    BILLING_DEFAULT_PROVIDER: 'mock',
    SUPABASE_SECRET_KEY: 'k',
    NEXT_PUBLIC_SUPABASE_URL: 'http://localhost:54321',
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'a',
    LOG_LEVEL: 'silent',
    NODE_ENV: 'test',
  },
}));

import { BillingIdentityConflict } from '../events';
import { handleProviderWebhook } from '../webhook-handler';

const validEvent = {
  provider: 'mock' as const,
  externalEventId: 'evt_1',
  type: 'subscription_created' as const,
  accountId: 'a1',
  externalSubscriptionId: 'sub_1',
  externalPriceId: 'price_pro_month',
  status: 'active' as const,
  currentPeriodStart: '2026-07-08T00:00:00Z',
  currentPeriodEnd: '2026-08-08T00:00:00Z',
  cancelAtPeriodEnd: false,
  raw: {},
};

const financialAnomalyEvent = {
  provider: 'mercadopago' as const,
  type: 'financial_anomaly_observed' as const,
  externalEventId: 'mercadopago:webhook:notification-partial',
  accountReference: '00000000-0000-0000-0000-00000000a111',
  externalSubscriptionId: 'preapproval-partial',
  observation: {
    anomalyType: 'partial_refund' as const,
    externalResourceId: 'payment-partial',
    observedStatus: 'approved',
    originalAmount: 19_990,
    affectedAmount: 5_000,
    currency: 'CLP',
  },
  raw: { payer: { email: 'never-log-this@example.com' } },
};

describe('handleProviderWebhook', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getPaymentProvider.mockImplementation((providerName: string) => ({
      name: providerName,
      verifyWebhook: mocks.verifyWebhook,
    }));
    mocks.maybeSingle.mockResolvedValue({ data: { user_id: 'owner-1' } });
    mocks.getUserById.mockResolvedValue({ data: { user: null }, error: null });
    mocks.resolvePlanByExternalPrice.mockResolvedValue({
      planId: 'plan-pro-month',
      planSlug: 'pro',
      planName: 'Plus',
      interval: 'month',
    });
    mocks.adminRpc.mockResolvedValue({
      data: [{ account_id: 'a1', checkout_intent_id: null, subscription_id: 'sub_1' }],
      error: null,
    });
  });

  it('returns 400 when the signature is invalid', async () => {
    mocks.verifyWebhook.mockResolvedValue(null);

    const result = await handleProviderWebhook('mock', '{}', 'bad');

    expect(result.status).toBe(400);
    expect(mocks.reduceBillingEvent).not.toHaveBeenCalled();
  });

  it('logs the outcome status with the handler duration for every delivery', async () => {
    mocks.verifyWebhook.mockResolvedValue(null);

    await handleProviderWebhook('mercadopago', '{}', 'bad', { webhookId: 'notification_timed' });

    expect(mocks.logger.info).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'billing.webhook.completed',
        webhookId: 'notification_timed',
        status: 400,
        durationMs: expect.any(Number),
      }),
      'Billing webhook completed',
    );
  });

  it('names a signed but unprocessable resource instead of blaming the signature', async () => {
    mocks.verifyWebhook.mockResolvedValue({
      provider: 'mercadopago',
      type: 'webhook_rejected',
      externalEventId: 'notification_bad_resource',
      reason: 'invalid_resource',
      resourceType: 'payment',
      resourceId: 'payment_bad',
    });

    await expect(handleProviderWebhook('mercadopago', '{}', 'sig')).resolves.toEqual({
      status: 400,
      body: { error: 'invalid_resource' },
    });
    expect(mocks.logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'billing.webhook.invalid_resource',
        resourceType: 'payment',
      }),
      expect.any(String),
    );
    expect(mocks.reduceBillingEvent).not.toHaveBeenCalled();
  });

  it('acknowledges a signed resource that Iroko did not create without persisting work', async () => {
    mocks.verifyWebhook.mockResolvedValue({
      provider: 'mercadopago',
      type: 'webhook_acknowledged',
      reason: 'unrelated_resource',
      externalEventId: 'notification_foreign',
      resourceType: 'subscription',
      resourceId: 'preapproval_foreign',
      raw: {},
    });

    await expect(handleProviderWebhook('mercadopago', '{}', 'sig')).resolves.toEqual({
      status: 200,
      body: { result: 'ignored' },
    });
    expect(mocks.adminRpc).not.toHaveBeenCalled();
    expect(mocks.reduceBillingEvent).not.toHaveBeenCalled();
  });

  it('returns 500 so Mercado Pago retries when provider resource retrieval fails', async () => {
    mocks.verifyWebhook.mockRejectedValue(new Error('mercadopago_fetch_failed_503'));

    await expect(handleProviderWebhook('mercadopago', '{}', 'sig')).resolves.toEqual({
      status: 500,
      body: { error: 'provider_verification_failed' },
    });
    expect(mocks.reduceBillingEvent).not.toHaveBeenCalled();
  });

  it('acknowledges a valid provider event that needs no local billing mutation', async () => {
    mocks.verifyWebhook.mockResolvedValue({
      provider: 'mercadopago',
      type: 'webhook_acknowledged',
      reason: 'unlinked_payment',
      externalEventId: 'notification_1',
      resourceType: 'payment',
      resourceId: 'payment_1',
      raw: { id: 'notification_1' },
    });

    await expect(handleProviderWebhook('mercadopago', '{}', 'sig')).resolves.toEqual({
      status: 200,
      body: { result: 'ignored' },
    });
    expect(mocks.reduceBillingEvent).not.toHaveBeenCalled();
    expect(mocks.adminRpc).toHaveBeenCalledWith('enqueue_billing_recovery_job', {
      p_external_event_id: 'notification_1',
      p_provider: 'mercadopago',
      p_reason: 'unlinked_payment',
      p_resource_id: 'payment_1',
      p_resource_type: 'payment',
    });
  });

  it('warns when Mercado Pago reports a linked payment status divergence', async () => {
    mocks.verifyWebhook.mockResolvedValue({
      provider: 'mercadopago',
      type: 'webhook_acknowledged',
      reason: 'payment_status_divergence',
      externalEventId: 'notification_divergence',
      resourceType: 'payment',
      resourceId: 'payment_divergence',
      observedStatus: 'refunded',
      raw: { id: 'notification_divergence' },
    });

    await expect(
      handleProviderWebhook('mercadopago', '{}', 'sig', {
        webhookId: 'notification_divergence',
      }),
    ).resolves.toEqual({ status: 200, body: { result: 'ignored' } });

    expect(mocks.logger.warn).toHaveBeenCalledWith(
      {
        action: 'billing.webhook.divergence',
        component: 'billing',
        provider: 'mercadopago',
        webhookId: 'notification_divergence',
        reason: 'payment_status_divergence',
      },
      'Billing webhook requires reconciliation',
    );
    const anomalyCall = mocks.adminRpc.mock.calls.find(
      ([name]) => name === 'upsert_billing_financial_anomaly',
    );
    expect(anomalyCall).toBeDefined();
    expect(anomalyCall?.[1]).toStrictEqual({
      p_account_id: undefined,
      p_affected_amount: undefined,
      p_anomaly_type: 'refund',
      p_currency: undefined,
      p_external_resource_id: 'payment_divergence',
      p_observed_status: 'refunded',
      p_original_amount: undefined,
      p_provider: 'mercadopago',
      p_subscription_id: undefined,
    });
    expect(mocks.reduceBillingEvent).not.toHaveBeenCalled();
  });

  it('warns and returns 200 for a signed but unsupported Mercado Pago topic', async () => {
    mocks.verifyWebhook.mockResolvedValue({
      provider: 'mercadopago',
      type: 'webhook_acknowledged',
      reason: 'unsupported_topic',
      externalEventId: 'notification_unsupported',
      resourceType: 'unknown',
      resourceId: 'plan_1',
      raw: { type: 'subscription_preapproval_plan', data: { id: 'plan_1' } },
    });

    await expect(
      handleProviderWebhook('mercadopago', '{}', 'sig', {
        webhookId: 'notification_unsupported',
      }),
    ).resolves.toEqual({ status: 200, body: { result: 'ignored' } });

    expect(mocks.logger.warn).toHaveBeenCalledWith(
      {
        action: 'billing.webhook.unsupported_topic',
        component: 'billing',
        provider: 'mercadopago',
        webhookId: 'notification_unsupported',
        reason: 'unsupported_topic',
      },
      'Billing webhook topic is not supported',
    );
    expect(mocks.reduceBillingEvent).not.toHaveBeenCalled();
    expect(mocks.adminRpc).not.toHaveBeenCalledWith(
      'enqueue_billing_recovery_job',
      expect.anything(),
    );
  });

  it('returns 500 when durable acknowledgement persistence fails', async () => {
    mocks.verifyWebhook.mockResolvedValue({
      provider: 'mercadopago',
      type: 'webhook_acknowledged',
      reason: 'payment_pending',
      externalEventId: 'notification_pending',
      resourceType: 'payment',
      resourceId: 'payment_pending',
      observedStatus: 'pending',
      raw: { secret: 'never-persist' },
    });
    mocks.adminRpc.mockResolvedValueOnce({ data: null, error: { code: 'db_failed' } });

    await expect(handleProviderWebhook('mercadopago', '{}', 'sig')).resolves.toEqual({
      status: 500,
      body: { error: 'billing_recovery_persistence_failed' },
    });
    expect(JSON.stringify(mocks.adminRpc.mock.calls)).not.toContain('never-persist');
  });

  it('logs receipt and the reduced result without the webhook body or signature', async () => {
    const mercadopagoEvent = { ...validEvent, provider: 'mercadopago' as const };
    mocks.verifyWebhook.mockResolvedValue(mercadopagoEvent);
    mocks.reduceBillingEvent.mockResolvedValue({ status: 'applied' });

    await expect(
      handleProviderWebhook('mercadopago', '{"email":"never-log-this"}', 'never-log-this', {
        webhookId: 'notification_1',
      }),
    ).resolves.toEqual({ status: 200, body: { result: 'applied' } });

    expect(mocks.logger.info).toHaveBeenNthCalledWith(
      1,
      {
        action: 'billing.webhook.received',
        component: 'billing',
        provider: 'mercadopago',
        webhookId: 'notification_1',
      },
      'Billing webhook received',
    );
    expect(mocks.logger.info).toHaveBeenNthCalledWith(
      2,
      {
        action: 'billing.webhook.reduced',
        component: 'billing',
        provider: 'mercadopago',
        webhookId: 'notification_1',
        result: 'applied',
        eventType: 'subscription_created',
      },
      'Billing webhook reduced',
    );
    expect(JSON.stringify(mocks.logger.info.mock.calls)).not.toContain('never-log-this');
  });

  describe('claims', () => {
    const claimEvent = {
      ...financialAnomalyEvent,
      observation: {
        anomalyType: 'claim' as const,
        externalResourceId: 'claim-1',
        observedStatus: 'opened:claim',
      },
    };
    const claimRecord = {
      p_provider: 'mercadopago',
      p_anomaly_type: 'claim',
      p_external_resource_id: 'claim-1',
      p_observed_status: 'opened:claim',
    };

    it('records a claim and raises an error log so someone answers it', async () => {
      mocks.verifyWebhook.mockResolvedValue(claimEvent);

      await expect(handleProviderWebhook('mercadopago', '{}', 'sig')).resolves.toEqual({
        status: 200,
        body: { result: 'financial_anomaly_observed' },
      });
      expect(mocks.adminRpc).toHaveBeenCalledWith(
        'upsert_billing_financial_anomaly',
        expect.objectContaining({ ...claimRecord, p_account_id: 'a1', p_subscription_id: 'sub_1' }),
      );
      expect(mocks.logger.error).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'billing.webhook.claim_received',
          claimId: 'claim-1',
          observedStatus: 'opened:claim',
          accountId: 'a1',
        }),
        'Mercado Pago claim needs an answer',
      );
      expect(mocks.reduceBillingEvent).not.toHaveBeenCalled();
    });

    it('records a claim that belongs to no known subscription', async () => {
      mocks.verifyWebhook.mockResolvedValue({
        ...claimEvent,
        accountReference: null,
        externalSubscriptionId: null,
      });
      mocks.adminRpc.mockResolvedValue({ data: 'anomaly-1', error: null });

      await expect(handleProviderWebhook('mercadopago', '{}', 'sig')).resolves.toMatchObject({
        status: 200,
      });
      expect(mocks.adminRpc.mock.calls).toEqual([
        ['upsert_billing_financial_anomaly', expect.objectContaining(claimRecord)],
      ]);
    });

    it('records a claim even when its subscription cannot be resolved', async () => {
      mocks.verifyWebhook.mockResolvedValue(claimEvent);
      mocks.adminRpc.mockResolvedValueOnce({ data: [], error: null });

      await expect(handleProviderWebhook('mercadopago', '{}', 'sig')).resolves.toMatchObject({
        status: 200,
      });
      expect(mocks.adminRpc).toHaveBeenCalledWith(
        'upsert_billing_financial_anomaly',
        expect.objectContaining(claimRecord),
      );
    });

    it('does not raise the alert again for a closed claim', async () => {
      mocks.verifyWebhook.mockResolvedValue({
        ...claimEvent,
        observation: { ...claimEvent.observation, observedStatus: 'closed:claim' },
      });

      await handleProviderWebhook('mercadopago', '{}', 'sig');

      expect(mocks.logger.error).not.toHaveBeenCalled();
    });
  });

  it('persists a verified Mercado Pago financial anomaly without reducing access', async () => {
    mocks.verifyWebhook.mockResolvedValue(financialAnomalyEvent);
    mocks.adminRpc.mockResolvedValueOnce({
      data: [
        {
          account_id: '00000000-0000-0000-0000-00000000a001',
          checkout_intent_id: '00000000-0000-0000-0000-00000000a111',
          subscription_id: '00000000-0000-0000-0000-00000000a002',
        },
      ],
      error: null,
    });
    mocks.adminRpc.mockResolvedValueOnce({ data: 'anomaly-1', error: null });

    await expect(
      handleProviderWebhook('mercadopago', '{"payer":"never-log-this@example.com"}', 'sig', {
        webhookId: 'notification-partial',
      }),
    ).resolves.toEqual({ status: 200, body: { result: 'financial_anomaly_observed' } });

    expect(mocks.adminRpc).toHaveBeenCalledWith('resolve_billing_checkout_reference', {
      p_external_reference: '00000000-0000-0000-0000-00000000a111',
      p_external_subscription_id: 'preapproval-partial',
    });
    expect(mocks.adminRpc).toHaveBeenCalledWith('upsert_billing_financial_anomaly', {
      p_provider: 'mercadopago',
      p_anomaly_type: 'partial_refund',
      p_external_resource_id: 'payment-partial',
      p_observed_status: 'approved',
      p_account_id: '00000000-0000-0000-0000-00000000a001',
      p_subscription_id: '00000000-0000-0000-0000-00000000a002',
      p_original_amount: 19_990,
      p_affected_amount: 5_000,
      p_currency: 'CLP',
    });
    expect(mocks.reduceBillingEvent).not.toHaveBeenCalled();
    expect(mocks.adminRpc).not.toHaveBeenCalledWith(
      'enqueue_billing_recovery_job',
      expect.anything(),
    );
    expect(JSON.stringify(mocks.adminRpc.mock.calls)).not.toContain('never-log-this');
    expect(JSON.stringify(mocks.logger.info.mock.calls)).not.toContain('never-log-this');
  });

  it('replays a verified financial anomaly through the same durable identity', async () => {
    mocks.verifyWebhook.mockResolvedValue(financialAnomalyEvent);
    mocks.adminRpc.mockResolvedValue({
      data: [
        {
          account_id: '00000000-0000-0000-0000-00000000a001',
          checkout_intent_id: '00000000-0000-0000-0000-00000000a111',
          subscription_id: '00000000-0000-0000-0000-00000000a002',
        },
      ],
      error: null,
    });

    await handleProviderWebhook('mercadopago', '{}', 'sig');
    await handleProviderWebhook('mercadopago', '{}', 'sig');

    const anomalyCalls = mocks.adminRpc.mock.calls.filter(
      ([name]) => name === 'upsert_billing_financial_anomaly',
    );
    expect(anomalyCalls).toHaveLength(2);
    expect(anomalyCalls[0]?.[1]).toStrictEqual(anomalyCalls[1]?.[1]);
    expect(mocks.reduceBillingEvent).not.toHaveBeenCalled();
  });

  it.each([
    { data: [], error: null },
    { data: null, error: { code: 'resolver_failed' } },
  ])(
    'returns a retriable failure when financial anomaly correlation is unavailable',
    async (reply) => {
      mocks.verifyWebhook.mockResolvedValue(financialAnomalyEvent);
      mocks.adminRpc.mockResolvedValue(reply);

      await expect(handleProviderWebhook('mercadopago', '{}', 'sig')).resolves.toEqual({
        status: 500,
        body: { error: 'billing_correlation_failed' },
      });
      expect(mocks.adminRpc).not.toHaveBeenCalledWith(
        'upsert_billing_financial_anomaly',
        expect.anything(),
      );
      expect(mocks.reduceBillingEvent).not.toHaveBeenCalled();
    },
  );

  it('returns a retriable failure when financial anomaly persistence fails', async () => {
    mocks.verifyWebhook.mockResolvedValue(financialAnomalyEvent);
    mocks.adminRpc.mockResolvedValueOnce({
      data: [
        {
          account_id: '00000000-0000-0000-0000-00000000a001',
          checkout_intent_id: '00000000-0000-0000-0000-00000000a111',
          subscription_id: '00000000-0000-0000-0000-00000000a002',
        },
      ],
      error: null,
    });
    mocks.adminRpc.mockResolvedValueOnce({ data: null, error: { code: 'upsert_failed' } });

    await expect(handleProviderWebhook('mercadopago', '{}', 'sig')).resolves.toEqual({
      status: 500,
      body: { error: 'billing_anomaly_persistence_failed' },
    });
    expect(mocks.reduceBillingEvent).not.toHaveBeenCalled();
  });

  it.each(['missing_external_reference', 'missing_preapproval_id'] as const)(
    'returns a retriable failure for a verified anomaly with %s',
    async (reason) => {
      mocks.verifyWebhook.mockResolvedValue({
        provider: 'mercadopago',
        type: 'webhook_correlation_failed',
        externalEventId: `mercadopago:webhook:notification-${reason}`,
        resourceType: 'payment',
        resourceId: `payment-${reason}`,
        reason,
        raw: { payer: { email: 'never-log-this@example.com' } },
      });

      await expect(handleProviderWebhook('mercadopago', '{}', 'sig')).resolves.toEqual({
        status: 500,
        body: { error: 'billing_correlation_failed' },
      });
      expect(mocks.adminRpc).not.toHaveBeenCalled();
      expect(mocks.reduceBillingEvent).not.toHaveBeenCalled();
      expect(JSON.stringify(mocks.logger.error.mock.calls)).not.toContain('never-log-this');
    },
  );

  it.each([
    [null, { status: 200, body: { result: 'financial_anomaly_observed' } }],
    [{ code: 'XX000' }, { status: 500, body: { error: 'billing_anomaly_persistence_failed' } }],
  ])(
    'acknowledges an identity conflict only when the anomaly write succeeds (%j)',
    async (error, expected) => {
      mocks.verifyWebhook.mockResolvedValue(validEvent);
      mocks.reduceBillingEvent.mockRejectedValue(new BillingIdentityConflict('subscription:sub_1'));
      mocks.adminRpc.mockResolvedValue({ data: null, error });

      await expect(handleProviderWebhook('mock', '{}', 'sig')).resolves.toEqual(expected);
      expect(mocks.adminRpc).toHaveBeenCalledWith('upsert_billing_financial_anomaly', {
        p_provider: 'mock',
        p_anomaly_type: 'status_divergence',
        p_external_resource_id: 'subscription:sub_1',
        p_observed_status: 'billing_identity_conflict',
      });
    },
  );

  it('resolves a Mercado Pago intent reference before reducing the event', async () => {
    const event = {
      ...validEvent,
      provider: 'mercadopago' as const,
      accountId: '00000000-0000-0000-0000-00000000a111',
      externalSubscriptionId: 'preapproval-123',
    };
    mocks.verifyWebhook.mockResolvedValue(event);
    mocks.adminRpc.mockResolvedValue({
      data: [
        {
          account_id: '00000000-0000-0000-0000-00000000a001',
          checkout_intent_id: '00000000-0000-0000-0000-00000000a111',
        },
      ],
      error: null,
    });
    mocks.reduceBillingEvent.mockResolvedValue({ status: 'applied' });

    await expect(handleProviderWebhook('mercadopago', '{}', 'sig')).resolves.toEqual({
      status: 200,
      body: { result: 'applied' },
    });
    expect(mocks.adminRpc).toHaveBeenCalledWith('resolve_billing_checkout_reference', {
      p_external_reference: '00000000-0000-0000-0000-00000000a111',
      p_external_subscription_id: 'preapproval-123',
    });
    expect(mocks.reduceBillingEvent).toHaveBeenCalledWith({
      ...event,
      accountId: '00000000-0000-0000-0000-00000000a001',
    });
  });

  it('records a known foreign Mercado Pago subscription before reaching the reducer', async () => {
    mocks.verifyWebhook.mockResolvedValue({
      ...validEvent,
      provider: 'mercadopago',
      externalSubscriptionId: 'foreign-preapproval',
    });
    mocks.adminRpc
      .mockResolvedValueOnce({ data: null, error: { code: 'P4B01' } })
      .mockResolvedValueOnce({ data: 'anomaly-id', error: null });

    await expect(handleProviderWebhook('mercadopago', '{}', 'sig')).resolves.toEqual({
      status: 200,
      body: { result: 'financial_anomaly_observed' },
    });
    expect(mocks.reduceBillingEvent).not.toHaveBeenCalled();
    expect(mocks.adminRpc).toHaveBeenLastCalledWith('upsert_billing_financial_anomaly', {
      p_provider: 'mercadopago',
      p_anomaly_type: 'status_divergence',
      p_external_resource_id: 'subscription:foreign-preapproval',
      p_observed_status: 'billing_identity_conflict',
    });
  });

  it('rejects an uncorrelated historical Mercado Pago reference without mutation', async () => {
    mocks.verifyWebhook.mockResolvedValue({
      ...validEvent,
      provider: 'mercadopago',
      accountId: '00000000-0000-0000-0000-00000000a999',
      externalSubscriptionId: 'foreign-preapproval',
    });
    mocks.adminRpc.mockResolvedValue({ data: [], error: null });

    await expect(handleProviderWebhook('mercadopago', '{}', 'sig')).resolves.toEqual({
      status: 500,
      body: { error: 'billing_correlation_failed' },
    });
    expect(mocks.reduceBillingEvent).not.toHaveBeenCalled();
  });

  it('returns a retriable 500 when durable correlation is unavailable', async () => {
    mocks.verifyWebhook.mockResolvedValue({
      ...validEvent,
      provider: 'mercadopago',
      accountId: '00000000-0000-0000-0000-00000000a111',
    });
    mocks.adminRpc.mockRejectedValue(new Error('database unavailable'));

    await expect(handleProviderWebhook('mercadopago', '{}', 'sig')).resolves.toEqual({
      status: 500,
      body: { error: 'billing_correlation_failed' },
    });
    expect(mocks.reduceBillingEvent).not.toHaveBeenCalled();
  });

  it('returns 404 when the requested provider is not configured', async () => {
    mocks.getPaymentProvider.mockImplementation(() => {
      throw new Error('provider_not_configured');
    });

    await expect(handleProviderWebhook('paddle', '{}', 'sig')).resolves.toEqual({
      status: 404,
      body: { error: 'provider_not_configured' },
    });
    expect(mocks.verifyWebhook).not.toHaveBeenCalled();
  });

  it('never invents the free plan when a subscription price cannot be resolved', async () => {
    mocks.verifyWebhook.mockResolvedValue({
      ...validEvent,
      provider: 'stripe',
      externalPriceId: 'price_unknown',
    });
    mocks.reduceBillingEvent.mockRejectedValue(new Error('provider_price_mapping_not_found'));

    const result = await handleProviderWebhook('stripe', '{}', 'sig');

    expect(result.status).toBe(500);
    expect(mocks.reduceBillingEvent).toHaveBeenCalledWith(
      expect.objectContaining({ externalPriceId: 'price_unknown' }),
    );
    expect(mocks.captureServer).not.toHaveBeenCalled();
  });

  it('applies a valid event and captures activation only after the reducer commits', async () => {
    mocks.verifyWebhook.mockResolvedValue(validEvent);
    mocks.reduceBillingEvent.mockResolvedValue({ status: 'applied' });

    const result = await handleProviderWebhook('mock', JSON.stringify(validEvent), 'mock');

    expect(result).toEqual({ status: 200, body: { result: 'applied' } });
    expect(mocks.reduceBillingEvent).toHaveBeenCalledWith(validEvent);
    expect(mocks.captureServer).toHaveBeenCalledWith({
      event: 'subscription_activated',
      properties: { plan_slug: 'pro', interval: 'month', provider: 'mock' },
      distinctId: 'owner-1',
      accountId: 'a1',
      insertId: 'evt_1',
    });
    expect(mocks.notify).toHaveBeenCalledWith('owner-1', {
      type: 'success',
      title: 'Tu plan Plus está activo',
      link: '/dashboard/billing',
      emailDelivery: true,
    });
  });

  it('writes the activation notice in the language of the owner', async () => {
    mocks.verifyWebhook.mockResolvedValue(validEvent);
    mocks.reduceBillingEvent.mockResolvedValue({ status: 'applied' });
    mocks.getUserById.mockResolvedValue({
      data: { user: { user_metadata: { app_locale: 'en' } } },
      error: null,
    });

    await handleProviderWebhook('mock', JSON.stringify(validEvent), 'mock');

    expect(mocks.getUserById).toHaveBeenCalledExactlyOnceWith('owner-1');
    expect(mocks.notify).toHaveBeenCalledWith(
      'owner-1',
      expect.objectContaining({ title: 'Your Plus plan is active' }),
    );
  });

  it('does not link the notice to the billing page when payments are off', async () => {
    mocks.verifyWebhook.mockResolvedValue(validEvent);
    mocks.reduceBillingEvent.mockResolvedValue({ status: 'applied' });
    appConfig.features.billing = false;
    try {
      await handleProviderWebhook('mock', JSON.stringify(validEvent), 'mock');
    } finally {
      appConfig.features.billing = true;
    }
    expect(mocks.notify).toHaveBeenCalledWith(
      'owner-1',
      expect.objectContaining({ link: undefined }),
    );
  });

  it('still returns 200 when a post-commit notification fails', async () => {
    mocks.verifyWebhook.mockResolvedValue(validEvent);
    mocks.reduceBillingEvent.mockResolvedValue({ status: 'applied' });
    mocks.notify.mockRejectedValueOnce(new Error('insert failed'));

    const result = await handleProviderWebhook('mock', JSON.stringify(validEvent), 'mock');

    expect(result.status).toBe(200);
  });

  it('uses the provider supplied by the verified normalized event for analytics', async () => {
    const stripeEvent = { ...validEvent, provider: 'stripe' as const };
    mocks.verifyWebhook.mockResolvedValue(stripeEvent);
    mocks.reduceBillingEvent.mockResolvedValue({ status: 'applied' });

    await handleProviderWebhook('stripe', JSON.stringify(stripeEvent), 'sig');

    expect(mocks.captureServer).toHaveBeenCalledWith(
      expect.objectContaining({
        properties: expect.objectContaining({ provider: 'stripe' }),
      }),
    );
  });

  it('returns 200 for a duplicate without repeating side effects', async () => {
    mocks.verifyWebhook.mockResolvedValue(validEvent);
    mocks.reduceBillingEvent.mockResolvedValue({ status: 'duplicate' });

    const result = await handleProviderWebhook('mock', JSON.stringify(validEvent), 'mock');

    expect(result.status).toBe(200);
    expect(mocks.captureServer).not.toHaveBeenCalled();
    expect(mocks.notify).not.toHaveBeenCalled();
  });

  it('does not capture or notify for a non-activation event', async () => {
    mocks.verifyWebhook.mockResolvedValue({
      provider: 'mock',
      externalEventId: 'evt_invoice',
      type: 'invoice_paid',
      accountId: 'a1',
      externalSubscriptionId: 'sub_1',
      externalInvoiceId: 'in_1',
      amountPaid: 2500,
      currency: 'USD',
      paidAt: '2026-08-08T00:00:00Z',
      raw: {},
    });
    mocks.reduceBillingEvent.mockResolvedValue({ status: 'applied' });

    await handleProviderWebhook('mock', '{}', 'mock');

    expect(mocks.captureServer).not.toHaveBeenCalled();
    expect(mocks.notify).not.toHaveBeenCalled();
  });

  describe('Mercado Pago activation analytics', () => {
    const subscriptionActive = {
      provider: 'mercadopago' as const,
      externalEventId: 'evt_mp_active',
      type: 'subscription_updated' as const,
      accountId: 'intent-1',
      externalSubscriptionId: 'preapproval-1',
      status: 'active' as const,
      cancelAtPeriodEnd: false,
      raw: {},
    };

    function mockActivationClaim(rows: object[] | null, error: object | null = null) {
      mocks.adminRpc.mockImplementation((fn: string) =>
        Promise.resolve(
          fn === 'claim_billing_activation_report' ?
            { data: rows, error }
          : { data: [{ account_id: 'a1' }], error: null },
        ),
      );
    }

    beforeEach(() => {
      mocks.reduceBillingEvent.mockResolvedValue({ status: 'applied' });
      mocks.verifyWebhook.mockResolvedValue(subscriptionActive);
    });

    it('captures the activation when the checkout is confirmed for the first time', async () => {
      mockActivationClaim([{ account_id: 'a1', plan_slug: 'scale', plan_interval: 'month' }]);

      await handleProviderWebhook('mercadopago', '{}', 'sig');

      expect(mocks.adminRpc).toHaveBeenCalledWith('claim_billing_activation_report', {
        p_provider: 'mercadopago',
        p_external_subscription_id: 'preapproval-1',
      });
      expect(mocks.captureServer).toHaveBeenCalledWith({
        event: 'subscription_activated',
        properties: { plan_slug: 'scale', interval: 'month', provider: 'mercadopago' },
        distinctId: 'owner-1',
        accountId: 'a1',
        insertId: 'subscription_activated:preapproval-1',
      });
    });

    it('does not capture again when the activation was already claimed', async () => {
      mockActivationClaim([]);

      await handleProviderWebhook('mercadopago', '{}', 'sig');

      expect(mocks.captureServer).not.toHaveBeenCalled();
    });

    it('does not try to claim an activation for a duplicate delivery', async () => {
      mocks.reduceBillingEvent.mockResolvedValue({ status: 'duplicate' });

      await handleProviderWebhook('mercadopago', '{}', 'sig');

      expect(mocks.adminRpc).not.toHaveBeenCalledWith(
        'claim_billing_activation_report',
        expect.anything(),
      );
    });

    it('still acknowledges the webhook when the activation claim fails', async () => {
      mockActivationClaim(null, { code: 'PGRST202' });

      const result = await handleProviderWebhook('mercadopago', '{}', 'sig');

      expect(result.status).toBe(200);
      expect(mocks.captureServer).not.toHaveBeenCalled();
      expect(mocks.logger.error).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'billing.webhook.capture' }),
        'billing_activation_claim_failed:PGRST202',
      );
    });

    it('reports that the account owner could not be read', async () => {
      mockActivationClaim([{ account_id: 'a1', plan_slug: 'scale', plan_interval: 'month' }]);
      mocks.maybeSingle.mockResolvedValue({ data: null, error: { code: '42501' } });

      const result = await handleProviderWebhook('mercadopago', '{}', 'sig');

      expect(result.status).toBe(200);
      expect(mocks.captureServer).not.toHaveBeenCalled();
      expect(mocks.logger.error).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'billing.webhook.owner_read_failed', accountId: 'a1' }),
        'billing_account_owner_read_failed:42501',
      );
    });
  });

  it('returns 500 when the reducer cannot persist the verified event', async () => {
    mocks.verifyWebhook.mockResolvedValue(validEvent);
    mocks.reduceBillingEvent.mockRejectedValue(new Error('billing_rpc_failed'));

    const result = await handleProviderWebhook('mock', JSON.stringify(validEvent), 'mock');

    expect(result.status).toBe(500);
    expect(mocks.captureServer).not.toHaveBeenCalled();
    expect(mocks.notify).not.toHaveBeenCalled();
    expect(mocks.sentryScope.setTag).toHaveBeenNthCalledWith(1, 'billing_provider', 'mock');
    expect(mocks.sentryScope.setTag).toHaveBeenNthCalledWith(
      2,
      'billing_event_type',
      'subscription_created',
    );
    expect(mocks.sentryScope.setTag).toHaveBeenNthCalledWith(
      3,
      'billing_operation',
      'webhook_reduce',
    );
    expect(mocks.sentryScope.setContext).toHaveBeenCalledWith('billing_webhook', {
      account_id: 'a1',
      external_event_id: 'evt_1',
    });
    expect(mocks.captureException).toHaveBeenCalledWith(expect.any(Error));
  });
});
