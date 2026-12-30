import type { ErrorEvent, Log } from '@sentry/nextjs';

// Chunk load failures and generic network errors are almost always caused
// by the user's connection or a stale deploy mid-navigation, not an
// actionable bug — dropped on both client and server.
const NOISE_PATTERNS = /ChunkLoadError|Loading chunk|NetworkError/;

// Next 16 (cacheComponents): expected prerender interruption when a layout
// reads cookies() — React handles it and the route falls back to dynamic.
// This is a Next.js control-flow signal, not an error (IROKO-6 was this,
// surfaced only from local E2E runs). Server-only: never observed client-side.
const NEXT_PRERENDER_INTERRUPT_PATTERNS =
  /During prerendering, `cookies\(\)` rejects|HangingPromiseRejectionError/;

// In SDK 10 a dataCollection object opts into broader defaults. Explicitly
// keep identity, bodies and other payload data out when disabling URL queries.
export const sentryDataCollection = {
  userInfo: false,
  cookies: false,
  httpHeaders: false,
  httpBodies: [],
  urlQueryParams: false,
  graphQL: { document: true, variables: false },
  genAI: { inputs: false, outputs: false },
  databaseQueryData: false,
  stackFrameVariables: false,
  frameContextLines: 7,
};

function urlWithoutParameters(value: string): string {
  return value.split(/[?#]/, 1)[0] ?? '';
}

/** Keeps diagnostic paths while removing query/fragment values from error metadata. */
export function sanitizeSentryErrorUrls(event: ErrorEvent): ErrorEvent {
  const sanitized = { ...event };
  if (event.request) {
    const request = { ...event.request };
    delete request.query_string;
    if (request.url) request.url = urlWithoutParameters(request.url);
    if (request.headers) {
      const headers = { ...request.headers };
      for (const name of Object.keys(headers)) {
        const value = headers[name];
        if (value !== undefined && /^(?:referer|referrer)$/i.test(name)) {
          headers[name] = urlWithoutParameters(value);
        }
      }
      request.headers = headers;
    }
    sanitized.request = request;
  }
  if (event.breadcrumbs) {
    sanitized.breadcrumbs = event.breadcrumbs.map((breadcrumb) => {
      if (!breadcrumb.data) return breadcrumb;
      const data = { ...breadcrumb.data };
      for (const key of ['from', 'to', 'url']) {
        const value: unknown = data[key];
        if (typeof value === 'string') data[key] = urlWithoutParameters(value);
      }
      return { ...breadcrumb, data };
    });
  }
  return sanitized;
}

function eventMessage(event: ErrorEvent): string {
  return event.exception?.values?.[0]?.value ?? '';
}

/** Sentry beforeSend filter for the client SDK (instrumentation-client.ts). */
export function shouldFilterClientEvent(event: ErrorEvent): boolean {
  return NOISE_PATTERNS.test(eventMessage(event));
}

/** Sentry beforeSend filter for the server SDK (sentry.server.config.ts). */
export function shouldFilterServerEvent(event: ErrorEvent): boolean {
  const message = eventMessage(event);
  return NOISE_PATTERNS.test(message) || NEXT_PRERENDER_INTERRUPT_PATTERNS.test(message);
}

const BILLING_ACTION_PREFIX = 'billing.';
const EMAIL_PATTERN = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;

function maskEmails(value: string): string {
  return value.replace(EMAIL_PATTERN, '[email]');
}

/**
 * Sentry beforeSendLog filter for the server SDK. Vercel Hobby keeps runtime
 * logs for about an hour, so billing traces are retained in Sentry; every other
 * module stays out. Provider error text is free-form, hence the email masking.
 */
export function selectServerLog(log: Log): Log | null {
  const action = log.attributes?.action;
  if (typeof action !== 'string' || !action.startsWith(BILLING_ACTION_PREFIX)) return null;

  const attributes = Object.fromEntries(
    Object.entries(log.attributes ?? {}).map(([key, value]) => [
      key,
      typeof value === 'string' ? maskEmails(value) : value,
    ]),
  );
  return { ...log, message: maskEmails(String(log.message)), attributes };
}
