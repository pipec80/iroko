import { getTranslations } from 'next-intl/server';

import { Link } from '@/i18n/routing';
import { CookiePreferencesLink } from '@/components/layout/cookie-preferences-link';
import { appConfig } from '@/config/app.config';

export async function PublicFooter() {
  const t = await getTranslations('PublicFooter');

  // Only destinations that exist: a link to "#" reads as an unfinished product.
  const columns = [
    {
      title: t('section_product'),
      links: [
        { label: t('link_features'), href: '/product' },
        ...(appConfig.features.billing ? [{ label: t('link_pricing'), href: '/pricing' }] : []),
      ],
    },
    {
      title: t('section_company'),
      links: [
        { label: t('link_contact'), href: '/contact' },
        { label: t('link_privacy'), href: '/legal/privacy' },
        { label: t('link_terms'), href: '/legal/terms' },
      ],
      showCookiePreferences: appConfig.features.cookieConsent,
    },
  ];

  return (
    <footer style={{ background: 'var(--color-ink)' }}>
      <div className="mx-auto max-w-7xl px-8 py-16">
        <div className="grid grid-cols-1 gap-12 md:grid-cols-[2fr_1fr_1fr]">
          {/* Brand column */}
          <div className="flex flex-col gap-6">
            <Link href="/" className="flex items-center gap-2">
              <svg viewBox="0 0 32 32" width="28" height="28" aria-hidden="true">
                <rect width="32" height="32" rx="6" fill="var(--color-bone)" fillOpacity="0.08" />
                <circle
                  cx="16"
                  cy="16"
                  r="10"
                  fill="none"
                  stroke="var(--color-poppy)"
                  strokeWidth="2.2"
                />
                <circle cx="16" cy="16" r="3.5" fill="var(--color-cobalt)" />
              </svg>
              <span className="wordmark text-[20px]" style={{ color: 'var(--text-on-ink)' }}>
                {appConfig.brand}
              </span>
            </Link>
            <p className="text-sm/relaxed" style={{ color: 'var(--text-on-ink-muted)' }}>
              {t('brand_description')}
            </p>
            <p className="font-mono text-xs" style={{ color: 'var(--text-on-ink-muted)' }}>
              © 2026 {appConfig.brand} · v{appConfig.version}
            </p>
          </div>

          {columns.map(({ title, links, showCookiePreferences }) => (
            <div key={title} className="flex flex-col gap-4">
              <p className="eyebrow text-xs" style={{ color: 'var(--color-gold)' }}>
                {title}
              </p>
              {links.map(({ label, href }) => (
                <Link
                  key={href}
                  href={href}
                  className="text-sm transition-colors hover:opacity-80"
                  style={{ color: 'var(--text-on-ink-muted)' }}>
                  {label}
                </Link>
              ))}
              {showCookiePreferences && <CookiePreferencesLink />}
            </div>
          ))}
        </div>

        {/* Bottom strip */}
        <div
          className="mt-16 flex flex-col items-center justify-between gap-4 border-t pt-8 sm:flex-row"
          style={{ borderColor: 'var(--border-on-ink)' }}>
          <p className="font-mono text-xs" style={{ color: 'var(--text-on-ink-muted)' }}>
            {appConfig.name.toUpperCase()} · MICRO-SAAS BOILERPLATE · MADE WITH NEXT.JS 16 +
            SUPABASE
          </p>
          <p className="font-mono text-xs" style={{ color: 'var(--text-on-ink-muted)' }}>
            BUILD · REBRAND · DEPLOY · REPEAT
          </p>
        </div>
      </div>
    </footer>
  );
}
