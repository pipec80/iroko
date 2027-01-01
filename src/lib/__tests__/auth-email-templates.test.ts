// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { resolveLanguage } from '@/test/auth-email-language';

const emailChange = resolveLanguage(
  readFileSync('supabase/templates/email_change.html', 'utf8'),
  'es',
);

const CURRENT = 'antes@example.com';
const NEW = 'despues@example.com';

/**
 * Minimal stand-in for the Go template features this file uses: the
 * `{{ if eq .SendingTo .NewEmail }}…{{ else }}…{{ end }}` branch and plain
 * variables. Supabase Auth renders the template once per recipient with
 * `SendingTo` set to that recipient (secure email change).
 */
function renderFor(sendingTo: string): string {
  const isNew = sendingTo === NEW;
  return emailChange
    .replaceAll(
      /\{\{ if eq \.SendingTo \.NewEmail \}\}([\s\S]*?)\{\{ else \}\}([\s\S]*?)\{\{ end \}\}/g,
      (_match, forNew: string, forCurrent: string) => (isNew ? forNew : forCurrent),
    )
    .replaceAll('{{ .Email }}', CURRENT)
    .replaceAll('{{ .NewEmail }}', NEW)
    .replaceAll(/\s+/g, ' ');
}

describe('email change template (FIX-11 / O2T-10)', () => {
  it('should resolve every recipient-specific branch', () => {
    for (const recipient of [CURRENT, NEW]) {
      expect(renderFor(recipient)).not.toMatch(/\{\{\s*(?:if\s+eq\s+\.SendingTo\b|else\b)/);
    }
  });

  it('should ask the new address to confirm it as the new email', () => {
    const html = renderFor(NEW);
    expect(html).toContain('Confirma tu nuevo correo');
    expect(html).toContain('Confirmar mi nuevo correo');
    expect(html).not.toContain('Autorizar el cambio');
  });

  it('should ask the current address to authorize leaving it', () => {
    const html = renderFor(CURRENT);
    expect(html).toContain('Confirma que quieres dejar este correo');
    expect(html).toContain('Autorizar el cambio');
    expect(html).not.toContain('Confirma tu nuevo correo');
  });

  it('should name both addresses and the double confirmation in each message', () => {
    for (const recipient of [CURRENT, NEW]) {
      const html = renderFor(recipient);
      expect(html).toContain(CURRENT);
      expect(html).toContain(NEW);
      expect(html).toMatch(/ambas/);
    }
  });
});
