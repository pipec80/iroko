import { NextIntlClientProvider } from 'next-intl';
import { getMessages, getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';

import { LocaleHtmlLang } from '@/components/layout/locale-html-lang';
import { Providers } from '@/components/providers';
import { routing } from '@/i18n/routing';

export function generateStaticParams() {
  return routing.locales.map((locale) => ({ locale }));
}

export default async function LocaleLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;

  if (!routing.locales.includes(locale as (typeof routing.locales)[number])) {
    notFound();
  }

  setRequestLocale(locale);

  const t = await getTranslations({ locale, namespace: 'Common' });
  // Awaited here, not in a Suspense child: anything rendered inside a boundary
  // streams after the 200 is sent, so notFound() in a page (the [...rest]
  // catch-all, flag-off routes) used to answer 200 instead of 404 (Lote 4).
  const { CookieConsent, Errors } = await getMessages();

  return (
    <>
      <LocaleHtmlLang locale={locale} />
      <a
        href="#main-content"
        className="focus:bg-primary focus:text-primary-foreground sr-only focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-50 focus:rounded-lg focus:px-4 focus:py-2 focus:text-sm focus:font-bold focus:shadow-lg">
        {t('skipToContent')}
      </a>
      <NextIntlClientProvider messages={{ CookieConsent, Errors }} locale={locale}>
        <Providers>{children}</Providers>
      </NextIntlClientProvider>
    </>
  );
}
