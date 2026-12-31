import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  warn: vi.fn(),
  env: {
    VERCEL_ENV: undefined as string | undefined,
    TRUSTED_CLIENT_IP_HEADER: undefined as string | undefined,
    SITE_URL: 'https://www.example.com',
    NEXT_PUBLIC_SUPABASE_URL: 'https://example.supabase.co',
  },
}));
vi.mock('@/env', () => ({ env: mocks.env }));
vi.mock('@/lib/logger', () => ({ logger: { warn: mocks.warn } }));

const absentEnvironmentValue: undefined = undefined;

async function resolve(headers: Record<string, string>): Promise<string | null> {
  const { resolveTrustedClientIp } = await import('../request-client-ip');
  return resolveTrustedClientIp(new Headers(headers));
}

describe('trusted client IP outside Vercel', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    vi.stubEnv('LOCAL_VALIDATION', absentEnvironmentValue);
    vi.stubEnv('NEXT_PUBLIC_LOCAL_VALIDATION', absentEnvironmentValue);
    mocks.env.VERCEL_ENV = undefined;
    mocks.env.TRUSTED_CLIENT_IP_HEADER = undefined;
  });

  it('reads only the configured header', async () => {
    mocks.env.TRUSTED_CLIENT_IP_HEADER = 'x-real-ip';
    await expect(
      resolve({
        'x-real-ip': '192.0.2.1',
        'x-forwarded-for': '192.0.2.2',
        'x-vercel-forwarded-for': '192.0.2.3',
        'cf-connecting-ip': '192.0.2.4',
      }),
    ).resolves.toBe('192.0.2.1');
    expect(mocks.warn).not.toHaveBeenCalled();
  });

  it('fails closed without configuration and names the variable once', async () => {
    const headers = { 'x-real-ip': '192.0.2.1', 'x-forwarded-for': '192.0.2.2' };
    await expect(resolve(headers)).resolves.toBeNull();
    await expect(resolve(headers)).resolves.toBeNull();

    expect(mocks.warn).toHaveBeenCalledOnce();
    expect(mocks.warn.mock.calls[0]?.[1]).toContain('TRUSTED_CLIENT_IP_HEADER');
  });

  it.each(['192.0.2.1, 192.0.2.2', 'example.com', '192.0.2.1:443', ''])(
    'fails closed when the configured header carries "%s", without logging the value',
    async (value) => {
      mocks.env.TRUSTED_CLIENT_IP_HEADER = 'x-real-ip';
      await expect(resolve({ 'x-real-ip': value })).resolves.toBeNull();

      expect(mocks.warn).toHaveBeenCalledOnce();
      if (value) expect(JSON.stringify(mocks.warn.mock.calls)).not.toContain(value);
    },
  );

  it('keeps using the Vercel header on Vercel, ignoring the setting', async () => {
    mocks.env.VERCEL_ENV = 'production';
    mocks.env.TRUSTED_CLIENT_IP_HEADER = 'x-real-ip';
    await expect(
      resolve({ 'x-real-ip': '192.0.2.1', 'x-vercel-forwarded-for': '192.0.2.3' }),
    ).resolves.toBe('192.0.2.3');
    await expect(resolve({ 'x-real-ip': '192.0.2.1' })).resolves.toBeNull();
    expect(mocks.warn).not.toHaveBeenCalled();
  });
});
