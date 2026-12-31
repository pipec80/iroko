import type * as NextServer from 'next/server';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  getActiveAccountId: vi.fn(),
  getClaims: vi.fn(),
  captureServer: vi.fn(),
  prepare: vi.fn(),
  after: vi.fn<(task: () => Promise<void>) => void>(),
}));

vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof NextServer>()),
  after: mocks.after,
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn().mockResolvedValue({ rpc: mocks.rpc, auth: { getClaims: mocks.getClaims } }),
}));

vi.mock('@/lib/active-account', () => ({ getActiveAccountId: mocks.getActiveAccountId }));

vi.mock('@/lib/analytics/server', () => ({ captureServer: mocks.captureServer }));
vi.mock('@/lib/webhooks/registration', () => ({
  prepareWebhookUrlValidation: mocks.prepare,
  webhookRegistrationErrorCode: () => 'unsafe_destination',
}));

vi.mock('@sentry/nextjs', () => ({ withScope: vi.fn(), captureException: vi.fn() }));

vi.mock('@/env', () => ({
  env: {
    SITE_URL: 'http://localhost:3000',
    LOG_LEVEL: 'silent',
    NODE_ENV: 'test',
    SUPABASE_SECRET_KEY: 'test-key',
    NEXT_PUBLIC_SUPABASE_URL: 'http://localhost:54321',
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'test-anon-key',
  },
}));

import {
  createWebhookEndpoint,
  deleteWebhookEndpoint,
  listWebhookDeliveries,
  listWebhookEndpoints,
  updateWebhookEndpoint,
} from '../actions-webhooks';

const ENDPOINT_ID = '5f0c2b8e-3c4d-4b6a-9f1e-2a3b4c5d6e7f';

describe('webhooks server actions', () => {
  it('rejects endpoint and delivery reads from a stale account before RPC', async () => {
    await expect(listWebhookEndpoints('acct-2')).resolves.toEqual({
      data: null,
      error: 'account_changed',
    });
    await expect(listWebhookDeliveries('acct-2', { endpointId: ENDPOINT_ID })).resolves.toEqual({
      data: null,
      error: 'account_changed',
    });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('rejects creation from a stale account before destination validation', async () => {
    await expect(
      createWebhookEndpoint('acct-2', {
        url: 'https://example.com/hook',
        events: ['member.joined'],
      }),
    ).resolves.toEqual({ data: null, error: 'account_changed' });
    expect(mocks.prepare).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getActiveAccountId.mockResolvedValue('acct-1');
    mocks.getClaims.mockResolvedValue({ data: { claims: { sub: 'user-1' } } });
    mocks.prepare.mockResolvedValue({
      url: 'https://example.com/hook',
      ticket: 'ticket-1',
      version: 3,
    });
  });

  it('should return validation_error for an http url without calling the RPC', async () => {
    const result = await createWebhookEndpoint('acct-1', {
      url: 'http://example.com/hook',
      events: ['member.joined'],
    });
    expect(result.error).toBe('validation_error');
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('should return no_account when there is no active account', async () => {
    mocks.getActiveAccountId.mockResolvedValue(null);
    const result = await createWebhookEndpoint('acct-1', {
      url: 'https://example.com/hook',
      events: ['member.joined'],
    });
    expect(result.error).toBe('no_account');
  });

  it('should create an endpoint, return the secret once, and capture webhook_created', async () => {
    mocks.rpc.mockResolvedValue({
      data: [{ id: ENDPOINT_ID, secret: 'whsec_abc' }],
      error: null,
    });
    const result = await createWebhookEndpoint('acct-1', {
      url: 'https://example.com/hook',
      description: 'ci',
      events: ['member.joined'],
    });
    expect(result.data).toEqual({ id: ENDPOINT_ID, secret: 'whsec_abc' });
    expect(mocks.rpc).toHaveBeenCalledWith('create_webhook_endpoint_validated', {
      p_account_id: 'acct-1',
      p_url: 'https://example.com/hook',
      p_description: 'ci',
      p_events: ['member.joined'],
      p_validation_ticket: 'ticket-1',
    });
    await mocks.after.mock.calls[0]?.[0]();
    expect(mocks.captureServer).toHaveBeenCalledWith({
      event: 'webhook_created',
      properties: { event_count: 1 },
      distinctId: 'user-1',
      accountId: 'acct-1',
    });
  });

  it('should surface RPC errors (not_authorized)', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: 'not_authorized' } });
    const result = await listWebhookEndpoints('acct-1');
    expect(result.data).toBeNull();
    expect(result.error).toBe('not_authorized');
    expect(mocks.captureServer).not.toHaveBeenCalled();
  });

  it('returns the secret once even when analytics fails after the response', async () => {
    mocks.rpc.mockResolvedValue({
      data: [{ id: ENDPOINT_ID, secret: 'whsec_fixture' }],
      error: null,
    });
    mocks.captureServer.mockRejectedValueOnce(new Error('telemetry unavailable'));

    await expect(
      createWebhookEndpoint('acct-1', {
        url: 'https://example.com/hook',
        events: ['member.joined'],
      }),
    ).resolves.toEqual({ data: { id: ENDPOINT_ID, secret: 'whsec_fixture' } });
    expect(mocks.captureServer).not.toHaveBeenCalled();
    expect(mocks.after).toHaveBeenCalledOnce();
    await expect(mocks.after.mock.calls[0]?.[0]()).rejects.toThrow('telemetry unavailable');
    expect(mocks.rpc).toHaveBeenCalledOnce();
  });

  it('still returns the secret when the optional analytics actor read fails', async () => {
    mocks.getClaims.mockRejectedValueOnce(new Error('claims unavailable'));
    mocks.rpc.mockResolvedValue({
      data: [{ id: ENDPOINT_ID, secret: 'whsec_fixture' }],
      error: null,
    });

    await expect(
      createWebhookEndpoint('acct-1', {
        url: 'https://example.com/hook',
        events: ['member.joined'],
      }),
    ).resolves.toEqual({ data: { id: ENDPOINT_ID, secret: 'whsec_fixture' } });
    expect(mocks.after).not.toHaveBeenCalled();
    expect(mocks.rpc).toHaveBeenCalledOnce();
  });

  it.each([
    ['delete', 'delete_failed', () => deleteWebhookEndpoint({ id: ENDPOINT_ID })],
    ['endpoints', 'fetch_failed', () => listWebhookEndpoints('acct-1')],
    ['deliveries', 'fetch_failed', () => listWebhookDeliveries('acct-1', {})],
  ] as const)(
    'returns a stable error for %s without database diagnostics',
    async (_operation, expected, call) => {
      mocks.rpc.mockResolvedValue({
        data: null,
        error: { message: 'internal database diagnostic' },
      });
      await expect(call()).resolves.toEqual({ data: null, error: expected });
    },
  );

  it('preserves the not_found code when deleting a missing endpoint', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: 'not_found' } });
    await expect(deleteWebhookEndpoint({ id: ENDPOINT_ID })).resolves.toEqual({
      data: null,
      error: 'not_found',
    });
  });

  it('should map endpoint rows to camelCase', async () => {
    mocks.rpc.mockResolvedValue({
      data: [
        {
          id: ENDPOINT_ID,
          url: 'https://example.com/hook',
          description: null,
          events: ['member.joined'],
          enabled: true,
          created_at: '2026-07-08T00:00:00Z',
          updated_at: '2026-07-08T00:00:00Z',
        },
      ],
      error: null,
    });
    const result = await listWebhookEndpoints('acct-1');
    expect(result.data?.[0]).toEqual({
      id: ENDPOINT_ID,
      url: 'https://example.com/hook',
      description: null,
      events: ['member.joined'],
      enabled: true,
      createdAt: '2026-07-08T00:00:00Z',
      updatedAt: '2026-07-08T00:00:00Z',
    });
  });

  it('should update an endpoint passing enabled through', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: null });
    const result = await updateWebhookEndpoint({
      id: ENDPOINT_ID,
      url: 'https://example.com/hook',
      events: ['member.joined'],
      enabled: false,
    });
    expect(result.data).toBe(true);
    expect(mocks.rpc).toHaveBeenCalledWith('update_webhook_endpoint_validated', {
      p_endpoint_id: ENDPOINT_ID,
      p_url: 'https://example.com/hook',
      p_description: '',
      p_events: ['member.joined'],
      p_enabled: false,
      p_validation_ticket: 'ticket-1',
      p_expected_version: 3,
    });
  });

  it('does not mutate through RPC when destination validation fails', async () => {
    mocks.prepare.mockRejectedValue(new Error('unsafe_destination'));
    expect(
      (
        await createWebhookEndpoint('acct-1', {
          url: 'https://example.com/hook',
          events: ['member.joined'],
        })
      ).error,
    ).toBe('unsafe_destination');
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('should delete an endpoint by id', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: null });
    const result = await deleteWebhookEndpoint({ id: ENDPOINT_ID });
    expect(result.data).toBe(true);
    expect(mocks.rpc).toHaveBeenCalledWith('delete_webhook_endpoint', {
      p_endpoint_id: ENDPOINT_ID,
    });
  });

  it('should page deliveries with a keyset cursor', async () => {
    const rows = [
      {
        id: 'd2',
        endpoint_id: ENDPOINT_ID,
        event_type: 'member.joined',
        status: 'success',
        attempts: 1,
        last_status_code: 200,
        last_error: null,
        created_at: '2026-07-08T10:00:00Z',
        delivered_at: '2026-07-08T10:00:05Z',
      },
      {
        id: 'd1',
        endpoint_id: ENDPOINT_ID,
        event_type: 'member.removed',
        status: 'failed',
        attempts: 2,
        last_status_code: 500,
        last_error: 'http_500',
        created_at: '2026-07-08T09:00:00Z',
        delivered_at: null,
      },
    ];
    mocks.rpc.mockResolvedValue({ data: rows, error: null });

    const result = await listWebhookDeliveries('acct-1', { endpointId: ENDPOINT_ID, limit: 2 });

    expect(result.data?.entries).toHaveLength(2);
    expect(result.data?.entries[0]?.status).toBe('success');
    expect(result.data?.nextCursor).toEqual({ createdAt: '2026-07-08T09:00:00Z', id: 'd1' });
    expect(mocks.rpc).toHaveBeenCalledWith('list_webhook_deliveries', {
      p_account_id: 'acct-1',
      p_endpoint_id: ENDPOINT_ID,
      p_limit: 2,
      p_cursor_created_at: undefined,
      p_cursor_id: undefined,
    });
  });

  it('should set nextCursor to null on the last page', async () => {
    mocks.rpc.mockResolvedValue({ data: [], error: null });
    const result = await listWebhookDeliveries('acct-1', {});
    expect(result.data?.entries).toEqual([]);
    expect(result.data?.nextCursor).toBeNull();
  });
});
