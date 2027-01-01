import {
  Body,
  Button,
  Container,
  Head,
  Html,
  Preview,
  Section,
  Text,
} from '@react-email/components';
import { hasLocale } from 'next-intl';
import type React from 'react';

import type { AppLocale } from '@/config/app.config';
import { routing } from '@/i18n/routing-config';
import { getSafeNavigationHref } from '@/lib/validation/navigation-link';

import { emailTranslator } from '../translator';
import { BRAND, EmailLogo, EmailOrnament, S } from './_shared';

export type NotificationEmailProps = {
  type: 'info' | 'success' | 'warning' | 'error';
  title: string;
  body?: string;
  link?: string;
  /** App name shown in footer. Default shown in preview server. */
  appName?: string;
  /** Base site URL for relative links. Default shown in preview server. */
  siteUrl?: string;
  /** Reader's language. Default shown in preview server. */
  locale?: AppLocale;
};

const TYPE_COLOR: Record<NotificationEmailProps['type'], string> = {
  info: BRAND.cobalt,
  success: '#22c55e',
  warning: '#f59e0b',
  error: BRAND.poppy,
};

/** Email de notificación — complemento del canal in-app. */
export function NotificationEmail({
  type,
  title,
  body,
  link,
  appName = 'Iroko',
  siteUrl = 'http://localhost:3000',
  locale = 'es',
}: NotificationEmailProps): React.ReactElement {
  const t = emailTranslator(locale);
  const accent = TYPE_COLOR[type];

  const href = getSafeNavigationHref(link);
  let actionUrl: string | null = null;
  if (href) {
    if (href.startsWith('https://')) actionUrl = href;
    else {
      try {
        const base = new URL(siteUrl);
        // HTTP is permitted for the official local environment, never remote email destinations.
        const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname);
        if (
          !base.username &&
          !base.password &&
          (base.protocol === 'https:' || (loopback && base.protocol === 'http:'))
        ) {
          const hasLanguage = hasLocale(routing.locales, href.split(/[/?#]/)[1]);
          actionUrl = new URL(hasLanguage ? href : `/${locale}${href}`, base.origin).href;
        }
      } catch {
        // A broken base URL must not turn a valid relative link into an unsafe CTA.
      }
    }
  }

  return (
    <Html lang={locale}>
      <Head />
      <Preview>
        {title} — {appName}
      </Preview>
      <Body style={S.body}>
        <Container style={S.container}>
          <div style={S.header}>
            <EmailLogo brand={appName} />
          </div>
          <div style={S.content}>
            <Text
              style={{
                ...S.h1,
                fontSize: '20px',
                borderLeft: `4px solid ${accent}`,
                paddingLeft: '12px',
              }}>
              {title}
            </Text>
            {body && <Text style={S.p}>{body}</Text>}
            {actionUrl && (
              <Section style={S.section}>
                <Button href={actionUrl} style={{ ...S.button, backgroundColor: accent }}>
                  {t('notification.button')}
                </Button>
              </Section>
            )}
          </div>
          <EmailOrnament />
          <div style={S.footerWrap}>
            <Text style={S.footerText}>
              {t.rich('notification.footer', {
                app: appName,
                b: (chunks) => <strong>{chunks}</strong>,
              })}
            </Text>
          </div>
        </Container>
        <p style={S.tagline}>Saas · Template · Engine</p>
      </Body>
    </Html>
  );
}

export default NotificationEmail;
