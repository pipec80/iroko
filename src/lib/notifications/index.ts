import { after } from 'next/server';

import { accountLocale } from '@/i18n/to-locale';
import { createAdminClient } from '@/lib/supabase/admin';
import { logger } from '@/lib/logger';
import { emailEnabled, sendNotificationEmail } from '@/lib/email';
import { normalizeNavigationLink } from '@/lib/validation/navigation-link';

/** Tipo de notificación. Controla el color del ícono en el cliente. */
export type NotificationType = 'info' | 'success' | 'warning' | 'error';

/** Payload para crear una notificación vía `notify()`. */
export type NotificationPayload = {
  /** Categoría visual de la notificación. */
  type: NotificationType;
  /** Texto breve mostrado en bold. Máximo ~80 caracteres. */
  title: string;
  /** Detalle adicional opcional. */
  body?: string;
  /** URL de navegación al hacer click. */
  link?: string;
  /**
   * Si `true`, además de la notificación in-app también se envía un email al usuario.
   * Fire-and-forget: un fallo en el envío no cancela la notificación in-app.
   */
  emailDelivery?: boolean;
};

/**
 * Crea una notificación in-app para el usuario indicado.
 * Opcionalmente también entrega la notificación por email.
 *
 * @param userId - UUID del usuario destinatario (`auth.users.id`)
 * @param payload - Contenido y opciones de entrega
 * @throws invalid_link antes de persistir o programar email; también propaga errores de INSERT
 */
export async function notify(userId: string, payload: NotificationPayload): Promise<void> {
  const navigation = normalizeNavigationLink(payload.link);
  if (!navigation.valid) throw new Error(navigation.error);
  const link = navigation.href ?? undefined;
  const supabase = createAdminClient();
  const { error } = await supabase.from('notifications').insert({
    user_id: userId,
    type: payload.type,
    title: payload.title,
    body: payload.body,
    link,
  });

  if (error) {
    logger.error({ userId, action: 'notify' }, error.message);
    throw error;
  }

  // Entrega por email — después de responder para garantizar ejecución en serverless.
  if (payload.emailDelivery && emailEnabled()) {
    after(async () => {
      try {
        const {
          data: { user },
        } = await supabase.auth.admin.getUserById(userId);
        if (user?.email) {
          await sendNotificationEmail(user.email, {
            type: payload.type,
            title: payload.title,
            body: payload.body,
            link,
            locale: accountLocale(user),
          });
        }
      } catch (err: unknown) {
        logger.error(
          { userId, action: 'notification_email' },
          err instanceof Error ? err.message : 'Unknown error',
        );
      }
    });
  }
}
