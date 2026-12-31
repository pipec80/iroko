import * as Sentry from '@sentry/nextjs';

import { assertServices, inspectServices } from '@/lib/config/services';

/** Validates the configuration once per server, before it answers any request. */
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    try {
      assertServices(process.env, { includeRequired: true });
      await import('@/env');
    } catch (error) {
      const { stopServer } = await import('@/lib/config/stop-server');
      await stopServer(error);
    }
    const { logger } = await import('@/lib/logger');
    const off = inspectServices(process.env)
      .filter(({ state }) => state === 'off')
      .map(({ id }) => id);
    logger.info({ action: 'startup.services', off }, 'Optional services that are off');
    await import('../sentry.server.config');
  }
  if (process.env.NEXT_RUNTIME === 'edge') {
    await import('../sentry.edge.config');
  }
}

export const onRequestError = Sentry.captureRequestError;
