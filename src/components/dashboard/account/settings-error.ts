import type { useTranslations } from 'next-intl';

/** Translates an action error code; codes without their own text get the generic one. */
export function settingsErrorMessage(
  t: ReturnType<typeof useTranslations<'Settings'>>,
  code: string | undefined,
): string | null {
  if (!code) return null;
  const key = `errors.${code}` as 'errors.generic';
  return t(t.has(key) ? key : 'errors.generic');
}
