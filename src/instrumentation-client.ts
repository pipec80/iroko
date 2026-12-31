import * as Sentry from '@sentry/nextjs';
import { z } from 'zod';

import { deploymentEnvironment } from '@/lib/deployment-environment';
import {
  sanitizeSentryErrorUrls,
  sentryDataCollection,
  shouldFilterClientEvent,
} from '@/lib/sentry-filters';
import { sentryTraceOriginTargets } from '@/lib/sentry-trace-targets';

// Zod 4 probes `new Function` to enable its JIT; our CSP has no unsafe-eval,
// so every probe raised a CSP violation report (O2T-06). Never relax the CSP.
z.config({ jitless: true });

if (process.env.NEXT_PUBLIC_LOCAL_VALIDATION !== 'true') {
  Sentry.init({
    dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
    dataCollection: sentryDataCollection,

    // Separa production / preview / development en issues y alertas.
    // Fallback 'local' (no NODE_ENV): los builds de producción locales (E2E de
    // Playwright) no deben mezclarse con la producción real.
    environment: deploymentEnvironment(),

    // Release explícito: con la subida de source maps desactivada el plugin de
    // build no inyecta uno, y los eventos quedarían sin versión (O2T-05).
    release: process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA,

    tracesSampleRate: process.env.NODE_ENV === 'production' ? 0.1 : 1.0,

    // Sentry tests pathnames only for same-origin browser requests.
    tracePropagationTargets: [
      /^\/(?!\/)/,
      ...sentryTraceOriginTargets(process.env.NEXT_PUBLIC_SUPABASE_URL),
    ],

    // GDPR: mask all inputs and text in Session Replay
    replaysSessionSampleRate: 0.05,
    replaysOnErrorSampleRate: 1.0,
    integrations: [
      Sentry.replayIntegration({
        maskAllInputs: true,
        maskAllText: true,
      }),
    ],

    // Drop noise: network errors and chunk load failures are not actionable
    beforeSend(event) {
      return shouldFilterClientEvent(event) ? null : sanitizeSentryErrorUrls(event);
    },

    debug: false,
  });
}

// Instrumenta las navegaciones del App Router como spans (requerido por la
// convención instrumentation-client de Next.js 15+).
export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
