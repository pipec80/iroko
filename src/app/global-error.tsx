'use client';

import * as Sentry from '@sentry/nextjs';
import localFont from 'next/font/local';
import { usePathname } from 'next/navigation';
import { useEffect } from 'react';
import { AlertCircle } from 'lucide-react';

import { Errors as en } from '../../messages/en.json';
import { Errors as es } from '../../messages/es.json';
import { Errors as fr } from '../../messages/fr.json';
import { Errors as pt } from '../../messages/pt.json';
import { routing } from '@/i18n/routing-config';

import './globals.css';

const geistSans = localFont({
  src: './fonts/Geist-latin.woff2',
  variable: '--font-sans',
  weight: '100 900',
  display: 'swap',
});

const errorMessages = { en, es, fr, pt } satisfies Record<
  (typeof routing.locales)[number],
  typeof es
>;

export default function GlobalError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  const localeSegment = usePathname()?.split('/')[1];
  const locale = routing.locales.find((value) => value === localeSegment) ?? routing.defaultLocale;
  const messages = errorMessages[locale];

  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);

  return (
    <html lang={locale} className={geistSans.variable}>
      <body className="bg-background text-foreground">
        <main className="flex min-h-[60vh] flex-col items-center justify-center gap-6 p-8">
          <div className="bg-error/10 flex size-20 items-center justify-center rounded-full">
            <AlertCircle className="text-error size-9" strokeWidth={1.75} />
          </div>
          <div className="space-y-2 text-center">
            <h1 className="text-on-surface font-headline text-2xl font-bold tracking-tight">
              {messages.title}
            </h1>
            <p className="text-on-surface-variant max-w-md text-sm">
              {messages.global_description}
            </p>
            <button
              type="button"
              onClick={retry}
              className="bg-primary text-primary-foreground focus-visible:outline-ring mt-4 rounded-md px-4 py-2 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2">
              {messages.retry}
            </button>
          </div>
        </main>
      </body>
    </html>
  );
}
