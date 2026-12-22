import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const sentry = vi.hoisted(() => ({
  init: vi.fn(),
  replayIntegration: vi.fn(),
  pinoIntegration: vi.fn((options: unknown) => ({ name: 'Pino', options })),
  captureRouterTransitionStart: vi.fn(),
}));
vi.mock('@sentry/nextjs', () => sentry);

const absentEnvironmentValue: undefined = undefined;
const COMMIT_SHA = '2c54b83a1b2c3d4e5f60718293a4b5c6d7e8f901';

function initOptions(): { release?: string } {
  expect(sentry.init).toHaveBeenCalledOnce();
  return sentry.init.mock.calls[0]?.[0] as { release?: string };
}

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  for (const marker of ['LOCAL_VALIDATION', 'NEXT_PUBLIC_LOCAL_VALIDATION'])
    vi.stubEnv(marker, absentEnvironmentValue);
  vi.stubEnv('NEXT_PUBLIC_SENTRY_DSN', 'https://test@example.com/1');
});
afterEach(() => vi.unstubAllEnvs());

describe('Sentry release tagging (O2T-05)', () => {
  it('tags browser events with the Vercel commit SHA', async () => {
    vi.stubEnv('NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA', COMMIT_SHA);
    await import('../../instrumentation-client');
    expect(initOptions().release).toBe(COMMIT_SHA);
  });

  it('tags server events with the Vercel commit SHA', async () => {
    vi.stubEnv('VERCEL_GIT_COMMIT_SHA', COMMIT_SHA);
    await import('../../../sentry.server.config');
    expect(initOptions().release).toBe(COMMIT_SHA);
  });

  it('tags edge events with the Vercel commit SHA', async () => {
    vi.stubEnv('VERCEL_GIT_COMMIT_SHA', COMMIT_SHA);
    await import('../../../sentry.edge.config');
    expect(initOptions().release).toBe(COMMIT_SHA);
  });

  it('leaves the release unset outside Vercel so the SDK default applies', async () => {
    vi.stubEnv('VERCEL_GIT_COMMIT_SHA', absentEnvironmentValue);
    await import('../../../sentry.server.config');
    expect(initOptions().release).toBeUndefined();
  });
});

describe('Sentry billing logs', () => {
  it('forwards pino logs from the server through the billing-only filter', async () => {
    const { selectServerLog } = await import('../sentry-filters');
    await import('../../../sentry.server.config');

    const options = sentry.init.mock.calls[0]?.[0] as {
      integrations: { name: string }[];
      beforeSendLog: unknown;
    };
    expect(options.integrations).toEqual([
      { name: 'Pino', options: { log: { levels: ['info', 'warn', 'error', 'fatal'] } } },
    ]);
    expect(options.beforeSendLog).toBe(selectServerLog);
  });
});
