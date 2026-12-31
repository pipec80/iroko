import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { admitContactSubmission } from '../admission';

const { getHeaders, rpc, contactEnv } = vi.hoisted(() => ({
  getHeaders: vi.fn(),
  rpc: vi.fn(),
  contactEnv: {
    VERCEL_ENV: 'production' as string | undefined,
    TRUSTED_CLIENT_IP_HEADER: undefined as string | undefined,
    SITE_URL: 'http://localhost:3000',
    NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321',
  },
}));
vi.mock('next/headers', () => ({ headers: getHeaders }));
vi.mock('@/env', () => ({ env: contactEnv }));
vi.mock('@/lib/logger', () => ({ logger: { warn: vi.fn() } }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ rpc }) }));

describe('contact admission adapter', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    contactEnv.VERCEL_ENV = 'production';
    contactEnv.TRUSTED_CLIENT_IP_HEADER = undefined;
    vi.stubEnv('LOCAL_VALIDATION', undefined);
    vi.stubEnv('NEXT_PUBLIC_LOCAL_VALIDATION', undefined);
    getHeaders.mockResolvedValue(new Headers({ 'x-vercel-forwarded-for': '192.0.2.8' }));
  });

  afterEach(() => vi.unstubAllEnvs());

  it.each([
    [true, 'allowed'],
    [false, 'limited'],
  ])('maps the reservation decision %s', async (data, expected) => {
    rpc.mockResolvedValue({ data, error: null });
    await expect(admitContactSubmission()).resolves.toBe(expected);
    expect(rpc).toHaveBeenCalledExactlyOnceWith('admit_contact_submission', {
      p_client_ip: '192.0.2.8',
    });
  });

  it('requires the hosting identity before using the database', async () => {
    getHeaders.mockResolvedValue(new Headers());
    await expect(admitContactSubmission()).resolves.toBe('unavailable');
    expect(rpc).not.toHaveBeenCalled();
  });

  it('reserves with the configured proxy header outside Vercel', async () => {
    contactEnv.VERCEL_ENV = undefined;
    contactEnv.TRUSTED_CLIENT_IP_HEADER = 'x-real-ip';
    getHeaders.mockResolvedValue(new Headers({ 'x-real-ip': '192.0.2.9' }));
    rpc.mockResolvedValue({ data: true, error: null });

    await expect(admitContactSubmission()).resolves.toBe('allowed');
    expect(rpc).toHaveBeenCalledExactlyOnceWith('admit_contact_submission', {
      p_client_ip: '192.0.2.9',
    });
  });

  it('uses a local bucket for unhosted development with both destinations on loopback', async () => {
    contactEnv.VERCEL_ENV = undefined;
    vi.stubEnv('NODE_ENV', 'development');
    getHeaders.mockResolvedValue(new Headers());
    rpc.mockResolvedValue({ data: true, error: null });

    await expect(admitContactSubmission()).resolves.toBe('allowed');
    expect(rpc).toHaveBeenCalledExactlyOnceWith('admit_contact_submission', {
      p_client_ip: '127.0.0.1',
    });
  });

  it.each([
    { data: null, error: null },
    { data: null, error: { code: 'unavailable' } },
  ])('fails closed for an unavailable reservation', async (response) => {
    rpc.mockResolvedValue(response);
    await expect(admitContactSubmission()).resolves.toBe('unavailable');
  });
});
