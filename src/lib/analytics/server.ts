import 'server-only';

import { cookies } from 'next/headers';
import { PostHog } from 'posthog-node';
import { appConfig } from '@/config/app.config';

import { CONSENT_COOKIE_NAME, parseConsentValue } from '@/lib/cookie-consent';
import { logger } from '@/lib/logger';
import { createAdminClient } from '@/lib/supabase/admin';
import { env } from '@/env';
import { deploymentEnvironment } from '@/lib/deployment-environment';

import {
  parseAnalyticsEvent,
  type AnalyticsEventName,
  type AnalyticsEventProperties,
} from './events';
import { canCaptureOnServer } from './environment';

let warnedMissingToken = false;

/**
 * Whether `distinctId` has consented to analytics. The browser's
 * `cookie_consent` cookie (present on the same request for Server
 * Actions/route handlers a user's own browser called) is the primary,
 * always-fresh signal. Payment-provider webhooks carry no browser cookie at
 * all, so `subscription_activated` — the one event not tied to the caller's
 * own request — falls back to `profiles.analytics_consent`, which
 * AnalyticsProvider keeps synced for logged-in users. Absence of a signal
 * either way defaults to "not consented" (opt-out by default).
 */
async function hasAnalyticsConsent(distinctId: string): Promise<boolean> {
  const cookieStore = await cookies();
  const cookieConsent = parseConsentValue(cookieStore.get(CONSENT_COOKIE_NAME)?.value);
  if (cookieConsent) return cookieConsent.analytics;

  const admin = createAdminClient();
  const { data, error } = await admin
    .from('profiles')
    .select('analytics_consent')
    .eq('id', distinctId)
    .maybeSingle();
  if (error) {
    logger.error(
      { action: 'analytics.consent_read_failed', userId: distinctId },
      `analytics_consent_read_failed:${error.code}`,
    );
  }
  return data?.analytics_consent ?? false;
}

// COMMANDMENTS.md: same contract as client.ts — loud once in dev, silent no-op in prod.
function warnMissingTokenOnce(): void {
  if (warnedMissingToken || process.env.NODE_ENV === 'production') return;
  warnedMissingToken = true;
  logger.error(
    { action: 'analytics.capture' },
    'NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN variable required by PostHog is missing or ' +
      'un-configured, this causes events to be silently missed. This error stops ' +
      'appearing once NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN is configured',
  );
}

export type CaptureServerInput<TName extends AnalyticsEventName> = {
  event: TName;
  properties: AnalyticsEventProperties<TName>;
  /** Supabase user UUID (`claims.sub`). Never an email. */
  distinctId: string;
  /** Groups the event under `account` for tenant-level analytics. */
  accountId?: string;
  /** Sets `$insert_id` for de-duplication (e.g. a webhook's external event id). */
  insertId?: string;
};

/**
 * Captures a single server-side analytics event via posthog-node, after
 * confirming `input.distinctId` has consented (see `hasAnalyticsConsent`).
 * Creates a short-lived client, flushes immediately (`flushAt: 1`) and
 * always shuts it down — Server Actions/route handlers can terminate right
 * after returning, so nothing may be left queued.
 *
 * Never throws on a delivery failure: a PostHog outage must not break the
 * business operation it's instrumenting (same pattern as email delivery in
 * team/actions.ts) — failures are logged with context instead. A taxonomy
 * violation (unknown/sensitive property) still throws — that's a bug in our
 * own call site, not an operational failure.
 */
export async function captureServer<TName extends AnalyticsEventName>(
  input: CaptureServerInput<TName>,
): Promise<void> {
  if (!appConfig.features.analytics || !canCaptureOnServer()) return;
  if (!env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN) {
    warnMissingTokenOnce();
    return;
  }

  if (!(await hasAnalyticsConsent(input.distinctId))) return;

  const validated = parseAnalyticsEvent(input.event, input.properties);
  const tagged = { ...validated, environment: deploymentEnvironment() };
  const properties = input.insertId ? { ...tagged, $insert_id: input.insertId } : tagged;

  const client = new PostHog(env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN, {
    host: env.POSTHOG_HOST,
    flushAt: 1,
    flushInterval: 0,
  });

  try {
    client.capture({
      distinctId: input.distinctId,
      event: input.event,
      properties,
      groups: input.accountId ? { account: input.accountId } : undefined,
    });
    await client.shutdown();
  } catch (err) {
    logger.error(
      { action: 'analytics.capture', event: input.event },
      err instanceof Error ? err.message : 'captureServer failed',
    );
  }
}
