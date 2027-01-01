import { readdirSync, readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { routing } from '@/i18n/routing-config';
import { READ_LANGUAGE, resolveLanguage } from '@/test/auth-email-language';

const ROOT = 'supabase/templates';
const TRANSLATED = routing.locales.filter((locale) => locale !== 'es');
const SAME_IN_EVERY_LANGUAGE = /^(IR|O|K|Iroko|Saas · Template · Engine)$/;

const files = readdirSync(ROOT, { recursive: true, encoding: 'utf8' })
  .filter((file) => file.endsWith('.html'))
  .map((file) => file.replaceAll('\\', '/'));
const subjects = [
  ...readFileSync('supabase/config.toml', 'utf8').matchAll(/^subject = (['"])(.*)\1$/gm),
].map((match) => match[2] ?? '');

function visibleTexts(html: string): string[] {
  return html
    .replace(/<!--[\s\S]*?-->|\{\{[\s\S]*?\}\}/g, ' ')
    .split(/<[^>]*>/)
    .map((text) => text.replace(/\s+/g, ' ').trim())
    .filter((text) => /\p{L}/u.test(text) && !SAME_IN_EVERY_LANGUAGE.test(text));
}

const links = (html: string) => html.match(/href="[^"]*"/g) ?? [];

describe('Supabase Auth emails', () => {
  it('should cover every template and subject', () => {
    expect(files).toHaveLength(14);
    expect(subjects).toHaveLength(12);
  });

  describe.each(files)('%s', (file) => {
    const source = readFileSync(`${ROOT}/${file}`, 'utf8').replace(/\s+/g, ' ');
    const spanish = resolveLanguage(source, 'es');

    it.each(routing.locales)('should be written in %s', (locale) => {
      const html = resolveLanguage(source, locale);

      expect(source).toContain(READ_LANGUAGE);
      expect(html).toContain(` lang="${locale}">`);
      expect(html.replace(READ_LANGUAGE, '')).not.toContain('$l');
      expect(links(html)).toEqual(links(spanish));
    });

    it.each(TRANSLATED)('should leave no Spanish text in %s', (locale) => {
      const texts = visibleTexts(resolveLanguage(source, locale));
      const original = visibleTexts(spanish);

      expect(texts).toHaveLength(original.length);
      expect(texts.filter((text) => original.includes(text))).toEqual([]);
    });
  });

  it.each(
    subjects.map((subject) => [resolveLanguage(subject, 'es').replace(READ_LANGUAGE, ''), subject]),
  )('should translate the subject "%s"', (_, subject) => {
    const versions = routing.locales.map((locale) =>
      resolveLanguage(subject, locale).replace(READ_LANGUAGE, ''),
    );

    expect(subject.startsWith(READ_LANGUAGE)).toBe(true);
    expect(new Set(versions).size).toBe(routing.locales.length);
    expect(versions.join('')).not.toMatch(/[{}]|^\s*$/);
  });
});
