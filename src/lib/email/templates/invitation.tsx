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
import type { Database } from '@/types/database';

import { emailTranslator } from '../translator';
import { BRAND, EmailLogo, EmailOrnament, S } from './_shared';

export type InvitationEmailProps = {
  inviterEmail: string;
  teamRole: Database['public']['Enums']['membership_role'];
  inviteUrl: string;
  /** App name shown in subject and body. Default shown in preview server. */
  appName?: string;
  /** Support email address. Default shown in preview server. */
  supportEmail?: string;
  /** Reader's language. Default shown in preview server. */
  locale?: AppLocale;
};

const roleBadge = {
  display: 'inline-block',
  backgroundColor: '#f1f5f9',
  color: '#334155',
  padding: '2px 10px',
  borderRadius: '999px',
  fontSize: '13px',
  fontWeight: 700,
} as const;

/** Email de invitación a unirse a un equipo. */
export function InvitationEmail({
  inviterEmail,
  teamRole,
  inviteUrl,
  appName = 'Iroko',
  supportEmail = 'support@example.com',
  locale = 'es',
}: InvitationEmailProps): React.ReactElement {
  const t = emailTranslator(locale);
  return (
    <Html lang={locale}>
      <Head />
      <Preview>{t('invitation.subject', { app: appName })}</Preview>
      <Body style={S.body}>
        <Container style={S.container}>
          <div style={S.header}>
            <EmailLogo brand={appName} />
          </div>
          <div style={S.content}>
            <Text style={S.h1}>{t('invitation.title', { app: appName })}</Text>
            <Text style={S.p}>
              {t.rich('invitation.body', {
                inviter: inviterEmail,
                role: t(`invitation.role_${teamRole}`),
                b: (chunks) => <strong>{chunks}</strong>,
                badge: (chunks) => <span style={roleBadge}>{chunks}</span>,
              })}
            </Text>
            <Text style={{ ...S.p, marginBottom: '32px' }}>{t('invitation.expiry')}</Text>
            <Section style={S.section}>
              <Button href={inviteUrl} style={S.button}>
                {t('invitation.button')}
              </Button>
            </Section>
          </div>
          <EmailOrnament />
          <div style={S.footerWrap}>
            <Text style={S.footerText}>
              {t('invitation.ignore')}{' '}
              <a href={`mailto:${supportEmail}`} style={{ color: BRAND.cobalt }}>
                {t('invitation.help')}
              </a>
            </Text>
          </div>
        </Container>
        <p style={S.tagline}>Saas · Template · Engine</p>
      </Body>
    </Html>
  );
}

export default InvitationEmail;
