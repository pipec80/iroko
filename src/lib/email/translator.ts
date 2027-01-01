import { createTranslator } from 'next-intl';

import type { AppLocale } from '@/config/app.config';

import { Emails as en } from '../../../messages/en.json';
import { Emails as es } from '../../../messages/es.json';
import { Emails as fr } from '../../../messages/fr.json';
import { Emails as pt } from '../../../messages/pt.json';

const EMAILS: Record<AppLocale, typeof es> = { en, es, fr, pt };

/** Texts in the reader's language, which may differ from the language of the current request. */
export function emailTranslator(locale: AppLocale) {
  return createTranslator({ locale, messages: EMAILS[locale] });
}
