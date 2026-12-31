// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const absentEnvironmentValue: undefined = undefined;

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv('SKIP_ENV_VALIDATION', absentEnvironmentValue);
  vi.stubEnv('SITE_URL', 'http://localhost:3000');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://127.0.0.1:54321');
  vi.stubEnv('SUPABASE_SECRET_KEY', 'synthetic-local-secret');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'synthetic-local-publishable');
  vi.stubEnv('IMPERSONATION_COOKIE_SECRET', 'ab'.repeat(32));
  vi.stubEnv('RESEND_API_KEY', 'synthetic-local-resend');
  vi.stubEnv('FROM_EMAIL', 'local@example.test');
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it('accepts a single-value client IP header, normalized to lowercase', async () => {
  vi.stubEnv('TRUSTED_CLIENT_IP_HEADER', 'X-Real-IP');
  const { env } = await import('../../env');
  expect(env.TRUSTED_CLIENT_IP_HEADER).toBe('x-real-ip');
});

// Clients can start these lists, and `next start` keeps the value they send.
it.each(['X-Forwarded-For', 'forwarded', 'x real ip'])(
  'rejects "%s" as the client IP header',
  async (header) => {
    vi.stubEnv('TRUSTED_CLIENT_IP_HEADER', header);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(import('../../env')).rejects.toThrow('Invalid environment variables');
  },
);
