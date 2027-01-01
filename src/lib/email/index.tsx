import { render } from '@react-email/components';
import React from 'react';
import { Resend } from 'resend';

import { appConfig, type AppLocale } from '@/config/app.config';
import { env } from '@/env';
import { isEmailConfigured } from '@/lib/config/services';
import { logger } from '@/lib/logger';

import { InvitationEmail, type InvitationEmailProps } from './templates/invitation';
import { NotificationEmail } from './templates/notification';
import { WelcomeEmail } from './templates/welcome';
import { emailTranslator } from './translator';

/** Opciones para el email de invitación de equipo. */
export type InvitationEmailOpts = {
  /** Email de quien invita. */
  inviterEmail: string;
  /** Rol asignado al invitado en el equipo. */
  teamRole: InvitationEmailProps['teamRole'];
  /** URL de aceptación con el token. */
  inviteUrl: string;
  /** Idioma de quien recibe. */
  locale: AppLocale;
};

/** Opciones para el email de notificación. */
export type NotificationEmailOpts = {
  /** Categoría visual de la notificación. */
  type: 'info' | 'success' | 'warning' | 'error';
  /** Título breve. */
  title: string;
  /** Detalle adicional opcional. */
  body?: string;
  /** URL de acción opcional. */
  link?: string;
  /** Idioma de quien recibe; el título y el detalle llegan ya escritos. */
  locale: AppLocale;
};

/** False when this installation has no mail service: check it before promising an email. */
export function emailEnabled(): boolean {
  return isEmailConfigured(env);
}

let resendClient: Resend | null = null;

function getResend(): Resend {
  if (!env.RESEND_API_KEY) throw new Error('email_not_configured');
  if (!resendClient) {
    resendClient = new Resend(env.RESEND_API_KEY);
  }
  return resendClient;
}

/**
 * Techo de espera por envío. Los transaccionales se mandan inline dentro de una
 * Server Action (ver dashboard/team/actions.ts), así que un proveedor que
 * cuelga —en vez de fallar rápido— bloquearía la respuesta hasta el timeout de
 * la plataforma y el usuario vería un error de red genérico en lugar del
 * reporte de entregas fallidas. Fallar acá lo convierte en un fallo contado.
 */
const SEND_TIMEOUT_MS = 8_000;

async function withTimeout<T>(promise: Promise<T>, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`${label} timed out after ${SEND_TIMEOUT_MS}ms`)),
          SEND_TIMEOUT_MS,
        );
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Entrega el email al catcher local (Mailpit) en vez de a Resend.
 *
 * Mailpit acepta ingesta por HTTP además de SMTP, así que el transporte local
 * usa el mismo `fetch` + JSON que Resend — sin cliente SMTP ni dependencias
 * extra. Sin esto no hay forma de ver ni testear un email de la app en local:
 * Resend es una API HTTP y Mailpit solo intercepta el SMTP de Supabase Auth,
 * por eso los emails de la app nunca aparecían en la bandeja.
 *
 * @throws si Mailpit rechaza el mensaje
 */
async function sendViaMailpit(
  to: string,
  subject: string,
  react: React.ReactElement,
): Promise<void> {
  const html = await render(react);

  const response = await fetch(`${env.MAILPIT_URL}/api/v1/send`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      From: { Email: env.FROM_EMAIL },
      To: [{ Email: to }],
      Subject: subject,
      HTML: html,
    }),
    signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
  }).catch(() => {
    logger.error({ action: 'send_email', provider: 'mailpit' }, 'Email delivery failed');
    throw new Error('Email delivery failed');
  });

  if (!response.ok) {
    logger.error(
      { action: 'send_email', provider: 'mailpit', status: response.status },
      'Email delivery failed',
    );
    throw new Error(`Mailpit rejected the message (HTTP ${response.status})`);
  }
}

/**
 * Envía un email transaccional: a Mailpit si hay catcher local configurado,
 * a Resend en cualquier otro caso.
 *
 * @param to - Dirección de email del destinatario
 * @param subject - Asunto del email
 * @param react - Template React Email
 * @throws `email_not_configured` sin servicio de correo; ver `emailEnabled()`
 * @throws si el proveedor devuelve un error — quien llama debe reportarlo, no
 *   tragárselo: un fallo de entrega invisible es indistinguible del éxito
 */
export async function sendEmail(
  to: string,
  subject: string,
  react: React.ReactElement,
): Promise<void> {
  const from = env.FROM_EMAIL;
  if (!from || !emailEnabled()) throw new Error('email_not_configured');
  if (env.MAILPIT_URL) {
    await sendViaMailpit(to, subject, react);
    return;
  }

  const { error } = await withTimeout(
    getResend().emails.send({ from, to, subject, react }),
    'Resend',
  ).catch(() => {
    logger.error({ action: 'send_email', provider: 'resend' }, 'Email delivery failed');
    throw new Error('Email delivery failed');
  });

  if (error) {
    const status =
      (
        Number.isInteger(error.statusCode) &&
        error.statusCode !== null &&
        error.statusCode >= 100 &&
        error.statusCode <= 599
      ) ?
        error.statusCode
      : undefined;
    logger.error({ action: 'send_email', provider: 'resend', status }, 'Email delivery failed');
    // Callers also log thrown messages; never propagate provider free text.
    throw new Error('Email delivery failed');
  }
}

/**
 * Envía el email de bienvenida tras el primer login del usuario.
 *
 * @param to - Email del nuevo usuario
 * @param firstName - Nombre de pila para personalizar el saludo
 * @param locale - Idioma de quien recibe
 */
export async function sendWelcomeEmail(
  to: string,
  firstName: string,
  locale: AppLocale,
): Promise<void> {
  await sendEmail(
    to,
    emailTranslator(locale)('welcome.subject', { app: appConfig.name }),
    React.createElement(WelcomeEmail, {
      firstName,
      locale,
      appName: appConfig.name,
      dashboardUrl: `${env.SITE_URL}/${locale}/dashboard`,
      supportEmail: appConfig.supportEmail,
    }),
  );
}

/**
 * Envía el email de invitación a un equipo.
 *
 * @param to - Email del invitado
 * @param opts - Datos de la invitación
 */
export async function sendInvitationEmail(to: string, opts: InvitationEmailOpts): Promise<void> {
  await sendEmail(
    to,
    emailTranslator(opts.locale)('invitation.subject', { app: appConfig.name }),
    React.createElement(InvitationEmail, {
      ...opts,
      appName: appConfig.name,
      supportEmail: appConfig.supportEmail,
    }),
  );
}

/**
 * Envía la notificación como email además del canal in-app.
 *
 * @param to - Email del destinatario
 * @param opts - Contenido de la notificación
 */
export async function sendNotificationEmail(
  to: string,
  opts: NotificationEmailOpts,
): Promise<void> {
  await sendEmail(
    to,
    opts.title,
    React.createElement(NotificationEmail, {
      ...opts,
      appName: appConfig.name,
      siteUrl: env.SITE_URL,
    }),
  );
}
