import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

vi.mock('@sentry/nextjs', () => ({
  init: vi.fn(),
  replayIntegration: vi.fn(),
  captureRouterTransitionStart: vi.fn(),
}));

beforeEach(() => {
  vi.resetModules();
  z.config({ jitless: false });
});
afterEach(() => z.config({ jitless: false }));

describe('Zod CSP compatibility (O2T-06)', () => {
  it('should disable the eval-based JIT when the browser entry loads', async () => {
    await import('../../instrumentation-client');

    expect(z.config().jitless).toBe(true);
  });
});
