import * as Sentry from '@sentry/nextjs';

import { deploymentEnvironment } from '@/lib/deployment-environment';
import { sanitizeSentryErrorUrls, sentryDataCollection } from '@/lib/sentry-filters';
import { sentryTraceOriginTargets } from '@/lib/sentry-trace-targets';

import { isLocalValidation } from './src/lib/local-validation';

if (!isLocalValidation(process.env)) {
  Sentry.init({
    dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
    dataCollection: sentryDataCollection,
    beforeSend: sanitizeSentryErrorUrls,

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

    debug: false,
  });
}
