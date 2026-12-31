import { act, render, waitFor } from '@testing-library/react';
import {
  PathnameContext,
  PathParamsContext,
  SearchParamsContext,
} from 'next/dist/shared/lib/hooks-client-context.shared-runtime';
import { afterEach, expect, it, vi } from 'vitest';

import { VercelAnalyticsConsent } from '../vercel-analytics-consent';
import { writeConsentCookie } from '@/lib/cookie-consent';

type Guard = (event: { type: string; url: string }) => unknown;
type SdkQueues = { vaq?: [string, Guard][]; siq?: [string, Guard][] };

function guard(queue: 'vaq' | 'siq'): Guard | undefined {
  return (window as SdkQueues)[queue]?.find(([kind]) => kind === 'beforeSend')?.[1];
}

function vercelScripts(): string[] {
  return [...document.querySelectorAll('script')].map((script) => script.src);
}

afterEach(() => vi.unstubAllEnvs());

// The other suite replaces the SDKs. This one checks the contract with the installed
// ones: each injects one script, which outlives React and must stay blocked.
it('injects one script per real SDK and blocks their events after revocation', async () => {
  vi.stubEnv('NEXT_PUBLIC_VERCEL_ENV', 'production');
  vi.stubEnv('NODE_ENV', 'production');
  // Loaded up front: a cold import can outlast waitFor's one second.
  await Promise.all([import('@vercel/analytics/next'), import('@vercel/speed-insights/next')]);
  render(
    <PathnameContext value="/es">
      <PathParamsContext value={{ locale: 'es' }}>
        <SearchParamsContext value={new URLSearchParams()}>
          <VercelAnalyticsConsent />
        </SearchParamsContext>
      </PathParamsContext>
    </PathnameContext>,
  );
  expect(vercelScripts()).toEqual([]);

  act(() => writeConsentCookie({ analytics: true, marketing: false }));
  await waitFor(() => expect(vercelScripts()).toHaveLength(2));
  await waitFor(() => expect(guard('vaq') && guard('siq')).toBeTruthy());
  const event = {
    type: 'pageview',
    url: 'http://localhost/es?token_hash=SYNTHETIC&email=SYNTHETIC#SYNTHETIC',
  };
  for (const queue of ['vaq', 'siq'] as const)
    expect(guard(queue)?.(event)).toEqual({ type: 'pageview', url: '/es' });

  act(() => writeConsentCookie({ analytics: false, marketing: false }));
  for (const queue of ['vaq', 'siq'] as const) expect(guard(queue)?.(event)).toBeNull();
  expect(vercelScripts()).toHaveLength(2);
});
