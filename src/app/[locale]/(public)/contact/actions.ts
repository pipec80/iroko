'use server';

import { z } from 'zod';

import { logger } from '@/lib/logger';
import { withServerAction } from '@/lib/server-action';
import { emailEnabled, sendNotificationEmail } from '@/lib/email';
import { appConfig } from '@/config/app.config';
import { admitContactSubmission } from '@/lib/contact/admission';
import { contactFormSchema, type ContactFormInput } from '@/lib/validation/contact';

export type ContactFormResult = {
  error?: 'send_failed' | 'rate_limited';
  fieldErrors?: Partial<Record<keyof ContactFormInput, string[]>>;
  success?: boolean;
};

export const submitContactForm = withServerAction(async function submitContactForm(
  _prev: ContactFormResult,
  formData: FormData,
): Promise<ContactFormResult> {
  const raw = {
    name: formData.get('name') ?? '',
    email: formData.get('email') ?? '',
    companySize: formData.get('company_size') || undefined,
    message: formData.get('message') ?? '',
  };

  const parsed = contactFormSchema.safeParse(raw);
  if (!parsed.success) {
    return { fieldErrors: z.flattenError(parsed.error).fieldErrors };
  }

  if (!emailEnabled()) return { error: 'send_failed' };

  const admission = await admitContactSubmission();
  if (admission !== 'allowed') {
    return { error: admission === 'limited' ? 'rate_limited' : 'send_failed' };
  }

  try {
    await sendNotificationEmail(appConfig.supportEmail, {
      type: 'info',
      locale: appConfig.defaultLocale,
      title: `Nuevo mensaje de contacto de ${parsed.data.name}`,
      body: [
        `Email: ${parsed.data.email}`,
        parsed.data.companySize ? `Tamaño de empresa: ${parsed.data.companySize}` : null,
        '',
        parsed.data.message,
      ]
        .filter(Boolean)
        .join('\n'),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'send_failed';
    logger.warn({ action: 'contact.submit', message }, 'submitContactForm failed');
    return { error: 'send_failed' };
  }

  logger.info({ action: 'contact.submit.success' }, 'Contact form submitted');
  return { success: true };
});
