import { hasLocale } from 'next-intl';

import type { AppLocale } from '@/config/app.config';

import { routing } from './routing-config';

import type { User } from '@supabase/supabase-js';

/** Narrows a stored language, which its owner can edit, to one the app has texts for. */
export function toLocale(value: unknown): AppLocale {
  return hasLocale(routing.locales, value) ? value : routing.defaultLocale;
}

/** Language of an account, as the database copies it from the profile to the Auth user. */
export function accountLocale(user: Pick<User, 'user_metadata'> | null | undefined): AppLocale {
  return toLocale(user?.user_metadata?.app_locale);
}
