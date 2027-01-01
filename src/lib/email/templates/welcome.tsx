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
import type React from 'react';

import type { AppLocale } from '@/config/app.config';

import { emailTranslator } from '../translator';
import { EmailLogo, EmailOrnament, S } from './_shared';

export type WelcomeEmailProps = {
  firstName?: string;
  /** App name shown in subject and body. Default shown in preview server. */
  appName?: string;
  /** Full dashboard URL. Default shown in preview server. */
  dashboardUrl?: string;
  /** Support email address. Default shown in preview server. */
  supportEmail?: string;
  /** Reader's language. Default shown in preview server. */
  locale?: AppLocale;
};

/** Email de bienvenida enviado tras el primer login confirmado. */
export function WelcomeEmail({
  firstName,
  appName = 'Iroko',
  dashboardUrl = 'http://localhost:3000/es/dashboard',
  supportEmail = 'support@example.com',
  locale = 'es',
}: WelcomeEmailProps): React.ReactElement {
  const t = emailTranslator(locale);
  return (
    <Html lang={locale}>
      <Head />
      <Preview>{t('welcome.preview', { app: appName })}</Preview>
      <Body style={S.body}>
        <Container style={S.container}>
          <div style={S.header}>
            <EmailLogo brand={appName} />
          </div>
          <div style={S.content}>
            <Text style={S.h1}>
              {firstName ?
                t('welcome.greeting', { name: firstName })
              : t('welcome.greeting_no_name')}
            </Text>
            <Text style={S.p}>
              {t.rich('welcome.body', {
                app: appName,
                b: (chunks) => <strong>{chunks}</strong>,
              })}
            </Text>
            <Section style={S.section}>
              <Button href={dashboardUrl} style={S.button}>
                {t('welcome.button')}
              </Button>
            </Section>
          </div>
          <EmailOrnament />
          <div style={S.footerWrap}>
            <Text style={S.footerText}>
              {t.rich('welcome.help', {
                email: supportEmail,
                link: (chunks) => (
                  <a href={`mailto:${supportEmail}`} style={S.link}>
                    {chunks}
                  </a>
                ),
              })}
            </Text>
          </div>
        </Container>
        <p style={S.tagline}>Saas · Template · Engine</p>
      </Body>
    </Html>
  );
}

export default WelcomeEmail;
