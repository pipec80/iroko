import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  getSubscriptionSnapshot: vi.fn(),
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  scope: { setTag: vi.fn(), setContext: vi.fn(), setFingerprint: vi.fn() },
  captureMessage: vi.fn(),
}));

vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ rpc: mocks.rpc }) }));
vi.mock('@/lib/logger', () => ({ logger: mocks.logger }));
vi.mock('../registry', () => ({
  getPaymentProvider: () => ({ getSubscriptionSnapshot: mocks.getSubscriptionSnapshot }),
}));
vi.mock('@sentry/nextjs', () => ({
  withScope: (callback: (scope: typeof mocks.scope) => void) => {
    callback(mocks.scope);
  },
  captureMessage: mocks.captureMessage,
}));

import { alertStalledCheckouts } from '../stalled-checkouts';

function stalled(id: string) {
  return {
    intent_id: `intent-${id}`,
    account_id: 'account-1',
    provider: 'mercadopago',
    external_subscription_id: `preapproval-${id}`,
    created_at: '2026-12-22T00:24:19Z',
  };
}

const budget = { batchSize: 20, maxDurationMs: 45_000 };

describe('alertStalledCheckouts', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.rpc.mockResolvedValue({ data: [stalled('a')], error: null });
  });

  it('alerts when the provider authorized a checkout that is still pending locally', async () => {
    mocks.getSubscriptionSnapshot.mockResolvedValue({ status: 'active' });

    await expect(alertStalledCheckouts(budget)).resolves.toEqual({
      scanned: 1,
      alerted: 1,
      abandoned: 0,
      failed: 0,
      deferred: 0,
    });

    expect(mocks.captureMessage).toHaveBeenCalledWith(
      'Billing checkout authorized by the provider but not confirmed',
      'error',
    );
    expect(mocks.scope.setFingerprint).toHaveBeenCalledWith(['billing-checkout-stalled']);
    expect(mocks.scope.setContext).toHaveBeenCalledWith('billing_checkout', {
      intent_id: 'intent-a',
      account_id: 'account-1',
      external_subscription_id: 'preapproval-a',
      started_at: '2026-12-22T00:24:19Z',
    });
    expect(mocks.logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'billing.checkout.stalled', intentId: 'intent-a' }),
      'Billing checkout authorized by the provider but not confirmed',
    );
  });

  it('stays silent when the buyer abandoned the payment', async () => {
    mocks.getSubscriptionSnapshot.mockResolvedValue({ status: 'incomplete' });

    const summary = await alertStalledCheckouts(budget);

    expect(summary).toMatchObject({ alerted: 0, abandoned: 1 });
    expect(mocks.captureMessage).not.toHaveBeenCalled();
  });

  it('keeps checking the remaining checkouts when one provider read fails', async () => {
    mocks.rpc.mockResolvedValue({ data: [stalled('a'), stalled('b')], error: null });
    mocks.getSubscriptionSnapshot
      .mockRejectedValueOnce(new Error('mercadopago_fetch_failed_503'))
      .mockResolvedValueOnce({ status: 'active' });

    const summary = await alertStalledCheckouts(budget);

    expect(summary).toMatchObject({ scanned: 2, alerted: 1, failed: 1 });
    expect(mocks.logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'billing.checkout.stalled_check_failed',
        intentId: 'intent-a',
        reason: 'mercadopago_fetch_failed_503',
      }),
      'Stalled checkout could not be verified with the provider',
    );
  });

  it('defers checkouts that no longer fit in the time budget', async () => {
    const summary = await alertStalledCheckouts({ batchSize: 20, maxDurationMs: 0 });

    expect(summary).toMatchObject({ scanned: 0, deferred: 1 });
    expect(mocks.getSubscriptionSnapshot).not.toHaveBeenCalled();
  });

  it('fails loudly when the pending checkouts cannot be read', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202' } });

    await expect(alertStalledCheckouts(budget)).rejects.toThrow(
      'billing_stalled_checkouts_read_failed:PGRST202',
    );
  });
});
