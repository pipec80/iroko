// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { resolveLanguage } from '@/test/auth-email-language';

// Cloud sends these variants ([remotes.iroko] in config.toml) with
// AUTH_EMAIL_OTP_ENABLED=true and magic links off (AUTH_MAGIC_LINK_ENABLED
// defaults to false), so a link block would lead to confirmation_failed.
const OTP_TEMPLATES = ['confirmation', 'magic_link'];

const STATIC_BLOCK =
  /\{\{ if (true|false) \}\}([\s\S]*?)(?:\{\{ else \}\}([\s\S]*?))?\{\{ end \}\}/g;

/** Resolves literal `{{ if true|false }}…{{ else }}…{{ end }}` blocks, as GoTrue renders them. */
function renderStatic(html: string): string {
  return html.replaceAll(STATIC_BLOCK, (_match, flag: string, then: string, otherwise = '') =>
    flag === 'true' ? then : otherwise,
  );
}

describe('Cloud OTP email templates', () => {
  it.each(OTP_TEMPLATES)('should send only the code in %s', (name) => {
    const rendered = renderStatic(
      resolveLanguage(readFileSync(`supabase/templates/otp/${name}.html`, 'utf8'), 'es'),
    );

    expect(rendered).toContain('{{ .Token }}');
    expect(rendered).not.toContain('/auth/click');
  });
});
