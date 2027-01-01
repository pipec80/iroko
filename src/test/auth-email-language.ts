export const READ_LANGUAGE = '{{ $l := printf `%v` .Data.app_locale }}';
const TRANSLATED: readonly string[] = ['en', 'pt', 'fr'];
/** The only language switch the Auth emails use; its texts never nest another condition. */
const SWITCH =
  /\{\{ if eq \$l `en` \}\}([\s\S]*?)\{\{ else if eq \$l `pt` \}\}([\s\S]*?)\{\{ else if eq \$l `fr` \}\}([\s\S]*?)\{\{ else \}\}([\s\S]*?)\{\{ end \}\}/g;

/** Resolves the language of a Supabase Auth template or subject, as its Go templates do. */
export function resolveLanguage(source: string, locale: string): string {
  const index = TRANSLATED.indexOf(locale);
  return (
    source
      // Prettier wraps long lines inside the conditions, which Go templates accept.
      .replace(/\s+/g, ' ')
      .replace(SWITCH, (...groups: string[]) => groups[index < 0 ? 4 : index + 1] ?? '')
  );
}
