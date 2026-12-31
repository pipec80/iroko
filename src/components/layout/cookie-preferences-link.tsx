'use client';

import { useTranslations } from 'next-intl';

import { reopenConsentBanner } from '@/lib/cookie-consent';

export function CookiePreferencesLink() {
  const t = useTranslations('PublicFooter');

  return (
    <button
      type="button"
      onClick={reopenConsentBanner}
      className="text-left text-sm transition-colors hover:opacity-80"
      style={{ color: 'var(--text-on-ink-muted)' }}>
      {t('link_cookie_preferences')}
    </button>
  );
}
