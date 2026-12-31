import * as Sentry from '@sentry/nextjs';

import { isLocalValidation } from './src/lib/local-validation';

import { deploymentEnvironment } from '@/lib/deployment-environment';
import {
  sanitizeSentryErrorUrls,
  selectServerLog,
  sentryDataCollection,
  shouldFilterServerEvent,
} from '@/lib/sentry-filters';
import { sentryTraceOriginTargets } from '@/lib/sentry-trace-targets';

if (!isLocalValidation(process.env)) {
  Sentry.init({
    dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
    dataCollection: sentryDataCollection,

    // Separa production / preview / development en issues y alertas.
    // Fallback 'local' (no NODE_ENV): los builds de producción locales (E2E de
    // Playwright) no deben mezclarse con la producción real.
    environment: process.env.VERCEL_ENV ?? deploymentEnvironment(),

    // Release explícito: con la subida de source maps desactivada el plugin de
    // build no inyecta uno, y los eventos quedarían sin versión (O2T-05).
    release: process.env.VERCEL_GIT_COMMIT_SHA,

    tracesSampleRate: process.env.NODE_ENV === 'production' ? 0.1 : 1.0,

    tracePropagationTargets: sentryTraceOriginTargets(
      process.env.SITE_URL,
      process.env.NEXT_PUBLIC_SUPABASE_URL,
    ),

    // Solo los logs de billing llegan a Sentry; el filtro descarta el resto.
    integrations: [Sentry.pinoIntegration({ log: { levels: ['info', 'warn', 'error', 'fatal'] } })],
    beforeSendLog: selectServerLog,

    beforeSend(event) {
      return shouldFilterServerEvent(event) ? null : sanitizeSentryErrorUrls(event);
    },

    debug: false,
  });
}
