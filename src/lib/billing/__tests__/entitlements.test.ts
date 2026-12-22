import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({ rpc: vi.fn() }));

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn().mockResolvedValue({ rpc: mocks.rpc }),
}));

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn() } }));

import { getEntitlements, hasFeature, getLimit, withinLimit } from '../entitlements';

interface EntitlementRpcRow {
  plan_slug: string;
  features: Record<string, boolean>;
  limits: Record<string, number>;
}

function entitlementRow(over?: Partial<EntitlementRpcRow>) {
  return [
    {
      plan_slug: 'pro',
      features: { webhooks_enabled: true },
      limits: { api_keys_max: 20 },
      ...over,
    },
  ];
}

describe('entitlements', () => {
  beforeEach(() => vi.clearAllMocks());

  it('maps the authoritative Pro RPC row into features and limits', async () => {
    mocks.rpc.mockResolvedValue({ data: entitlementRow(), error: null });
    const ent = await getEntitlements('a1');
    expect(ent).toEqual({
      planSlug: 'pro',
      features: { webhooks_enabled: true },
      limits: { api_keys_max: 20 },
    });
  });

  it('falls back to the free plan when entitlements cannot be read', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { code: 'entitlements_unavailable' } });

    await expect(getEntitlements('a1')).resolves.toEqual({
      planSlug: 'free',
      features: {},
      limits: {},
    });
  });

  it('maps the authoritative Free RPC row without inferring lifecycle details', async () => {
    mocks.rpc.mockResolvedValue({
      data: entitlementRow({ plan_slug: 'free', features: {}, limits: {} }),
      error: null,
    });

    await expect(getEntitlements('a1')).resolves.toEqual({
      planSlug: 'free',
      features: {},
      limits: {},
    });
    expect(mocks.rpc).toHaveBeenCalledWith('get_account_entitlements', {
      p_account_id: 'a1',
    });
  });

  it('hasFeature returns true for an enabled feature', async () => {
    mocks.rpc.mockResolvedValue({ data: entitlementRow(), error: null });
    expect(await hasFeature('a1', 'webhooks_enabled')).toBe(true);
  });

  it('hasFeature returns false for a missing feature', async () => {
    mocks.rpc.mockResolvedValue({ data: entitlementRow(), error: null });
    expect(await hasFeature('a1', 'nope')).toBe(false);
  });

  it('getLimit returns the numeric limit', async () => {
    mocks.rpc.mockResolvedValue({ data: entitlementRow(), error: null });
    expect(await getLimit('a1', 'api_keys_max')).toBe(20);
  });

  it('withinLimit is false when current reaches the limit', async () => {
    mocks.rpc.mockResolvedValue({ data: entitlementRow(), error: null });
    expect(await withinLimit('a1', 'api_keys_max', 20)).toBe(false);
    expect(await withinLimit('a1', 'api_keys_max', 19)).toBe(true);
  });

  it('never treats an unreadable plan as unlimited', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { code: 'XX000' } });

    await expect(getLimit('a1', 'api_keys_max')).rejects.toThrow(
      'billing_entitlements_unavailable',
    );
    await expect(withinLimit('a1', 'api_keys_max', 0)).rejects.toThrow(
      'billing_entitlements_unavailable',
    );
  });

  it('withinLimit treats a missing limit as unlimited', async () => {
    mocks.rpc.mockResolvedValue({ data: entitlementRow({ limits: {} }), error: null });
    expect(await withinLimit('a1', 'api_keys_max', 9999)).toBe(true);
  });
});
