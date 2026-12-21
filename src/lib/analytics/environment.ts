import { env } from '@/env';

/**
 * Deployment environment every analytics event is tagged with (O2T-07).
 * NEXT_PUBLIC_VERCEL_ENV is injected by Vercel (production | preview |
 * development); anything run outside Vercel — `pnpm dev`, CI — is `local`.
 */
export function analyticsEnvironment(): string {
  return process.env.NEXT_PUBLIC_VERCEL_ENV ?? 'local';
}

/**
 * Whether the browser SDK may send events from this environment. Local runs
 * stay out of the shared PostHog project unless they explicitly opt in
 * (`NEXT_PUBLIC_ANALYTICS_LOCAL_CAPTURE=true`), which CI E2E does: its
 * /ingest traffic is intercepted by Playwright and never reaches PostHog.
 */
export function canCaptureInBrowser(): boolean {
  return analyticsEnvironment() !== 'local' || env.NEXT_PUBLIC_ANALYTICS_LOCAL_CAPTURE === 'true';
}

/**
 * Whether server-side capture may run. posthog-node talks to PostHog
 * directly — nothing intercepts it — so local runs never send, opt-in or not.
 */
export function canCaptureOnServer(): boolean {
  return analyticsEnvironment() !== 'local';
}
