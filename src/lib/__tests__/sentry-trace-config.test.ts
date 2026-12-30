import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ErrorEvent } from '@sentry/nextjs';

type TraceOptions = {
  tracePropagationTargets?: (string | RegExp)[];
  dataCollection?: { urlQueryParams?: boolean; userInfo?: boolean; httpBodies?: unknown[] };
  beforeSend?: (event: ErrorEvent) => ErrorEvent | null;
};

const init = vi.hoisted(() => vi.fn<(options: TraceOptions) => void>());

vi.mock('@sentry/nextjs', () => ({
  init,
  replayIntegration: vi.fn(),
  pinoIntegration: vi.fn(),
  captureRouterTransitionStart: vi.fn(),
}));

function isListed(url: string): boolean {
  const config = init.mock.calls[0]?.[0];
  expect(config?.tracePropagationTargets).toBeDefined();
  return (
    config?.tracePropagationTargets?.some((target) =>
      typeof target === 'string' ? url.includes(target) : target.test(url),
    ) ?? false
  );
}

describe('Sentry trace destinations', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    vi.stubEnv('LOCAL_VALIDATION', undefined);
    vi.stubEnv('NEXT_PUBLIC_LOCAL_VALIDATION', undefined);
    vi.stubEnv('SITE_URL', 'https://application.example.test');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://configured.supabase.co');
  });

  afterEach(() => vi.unstubAllEnvs());

  it('uses the same-origin browser path and exact configured Supabase origin', async () => {
    await import('../../instrumentation-client');

    expect(isListed('/es/dashboard')).toBe(true);
    expect(isListed('https://configured.supabase.co/rest/v1/notifications')).toBe(true);
    expect(isListed('https://other.supabase.co/rest/v1/notifications')).toBe(false);
    expect(isListed('https://configured.supabase.co.example.test/')).toBe(false);
    expect(isListed('https://external.example.test/?ref=localhost')).toBe(false);
  });

  it.each([
    ['Node', () => import('../../../sentry.server.config')],
    ['Edge', () => import('../../../sentry.edge.config')],
  ] as const)('uses exact configured app and Supabase origins in %s', async (_runtime, load) => {
    await load();

    expect(isListed('https://application.example.test/es/dashboard')).toBe(true);
    expect(isListed('https://configured.supabase.co/auth/v1/user')).toBe(true);
    expect(isListed('https://application.example.test:448/es/dashboard')).toBe(false);
    expect(isListed('https://external.example.test/?next=https://application.example.test')).toBe(
      false,
    );
    expect(isListed('https://other.supabase.co/auth/v1/user')).toBe(false);
  });

  it.each([
    ['browser', () => import('../../instrumentation-client')],
    ['Node', () => import('../../../sentry.server.config')],
    ['Edge', () => import('../../../sentry.edge.config')],
  ] as const)(
    'removes request and navigation URL parameters from %s error events',
    async (_runtime, load) => {
      await load();
      const options = init.mock.calls[0]?.[0];
      const fixture = '/es/login?next=synthetic-invitation#fixture-fragment';
      const event: ErrorEvent = {
        type: undefined,
        exception: { values: [{ value: 'Actionable fixture error' }] },
        request: {
          method: 'GET',
          url: `https://application.example.test${fixture}`,
          query_string: 'next=synthetic-invitation',
          headers: { Referer: fixture },
        },
        breadcrumbs: [{ category: 'navigation', data: { from: fixture, to: '/es/dashboard' } }],
      };

      expect(options?.dataCollection).toMatchObject({
        urlQueryParams: false,
        userInfo: false,
        httpBodies: [],
      });
      const sanitized = options?.beforeSend?.(event);
      expect(sanitized?.exception).toEqual(event.exception);
      expect(sanitized?.request).toEqual({
        method: 'GET',
        url: 'https://application.example.test/es/login',
        headers: { Referer: '/es/login' },
      });
      expect(sanitized?.breadcrumbs?.[0]?.data).toEqual({ from: '/es/login', to: '/es/dashboard' });
      expect(event.request?.url).toContain('synthetic-invitation');
    },
  );
});
