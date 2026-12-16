// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const emailChange = readFileSync('supabase/templates/email_change.html', 'utf8');

describe('email change template (FIX-11)', () => {
  it('should name both the current and the new address', () => {
    expect(emailChange).toContain('{{ .Email }}');
    expect(emailChange).toContain('{{ .NewEmail }}');
  });

  it('should explain that each address confirms the change separately', () => {
    expect(emailChange).toMatch(/ambas direcciones/);
    expect(emailChange).not.toContain('Confirma tu nuevo correo');
  });
});
