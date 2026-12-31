import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  readEntitlements: vi.fn(),
  getActiveAccountId: vi.fn(),
}));

vi.mock('@/lib/billing/entitlements', () => ({ readEntitlements: mocks.readEntitlements }));
vi.mock('@/lib/active-account', () => ({ getActiveAccountId: mocks.getActiveAccountId }));
vi.mock('@sentry/nextjs', () => ({ withScope: vi.fn(), captureException: vi.fn() }));

import { getOrgEntitlements } from '../actions-entitlements';

describe('getOrgEntitlements', () => {
  it('rejects a read under the previous account before fetching capabilities', async () => {
    mocks.getActiveAccountId.mockResolvedValue('acc-2');

    await expect(getOrgEntitlements('acc-1')).resolves.toEqual({
      data: null,
      error: 'account_changed',
    });
    expect(mocks.readEntitlements).not.toHaveBeenCalled();
  });

  beforeEach(() => vi.clearAllMocks());

  it('should return the entitlements of the active account', async () => {
    mocks.getActiveAccountId.mockResolvedValue('acc-1');
    mocks.readEntitlements.mockResolvedValue({
      planSlug: 'free',
      features: { webhooks_enabled: false },
      limits: { api_keys_max: 2 },
    });
    const res = await getOrgEntitlements('acc-1');
    expect(mocks.readEntitlements).toHaveBeenCalledWith('acc-1');
    expect(res.data?.planSlug).toBe('free');
    expect(res.data?.features.webhooks_enabled).toBe(false);
  });

  it('distinguishes an unavailable plan from a confirmed Free plan', async () => {
    mocks.getActiveAccountId.mockResolvedValue('acc-1');
    mocks.readEntitlements.mockResolvedValue(null);

    await expect(getOrgEntitlements('acc-1')).resolves.toEqual({
      data: null,
      error: 'billing_entitlements_unavailable',
    });
  });

  it('should return an error when there is no active account', async () => {
    mocks.getActiveAccountId.mockResolvedValue(null);
    const res = await getOrgEntitlements('acc-1');
    expect(res.data).toBeNull();
    expect(res.error).toBe('no_active_account');
  });
});
