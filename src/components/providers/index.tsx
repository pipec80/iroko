'use client';

import type * as React from 'react';
import { QueryProvider } from './query-provider';
import { AnalyticsProvider } from './analytics-provider';
import { VercelAnalyticsConsent } from './vercel-analytics-consent';
import { Toaster } from '@/components/ui/sonner';
import { CookieConsentBanner } from '@/components/cookie-consent-banner';
import { appConfig } from '@/config/app.config';

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <QueryProvider>
      {children}
      <Toaster position="top-right" richColors closeButton />
      {appConfig.features.cookieConsent && <CookieConsentBanner />}
      {appConfig.features.analytics && <AnalyticsProvider />}
      {appConfig.features.analytics && <VercelAnalyticsConsent />}
    </QueryProvider>
  );
}
