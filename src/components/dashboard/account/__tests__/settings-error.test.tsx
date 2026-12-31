import { render, screen } from '@testing-library/react';
import { NextIntlClientProvider, useTranslations } from 'next-intl';
import { describe, expect, it } from 'vitest';

import messages from '../../../../../messages/es.json';
import { settingsErrorMessage } from '../settings-error';

function Probe({ code }: { code: string | undefined }) {
  const t = useTranslations('Settings');
  return <p>{settingsErrorMessage(t, code)}</p>;
}

function show(code: string | undefined) {
  render(
    <NextIntlClientProvider locale="es" messages={messages}>
      <Probe code={code} />
    </NextIntlClientProvider>,
  );
  return screen.getByRole('paragraph').textContent;
}

describe('settingsErrorMessage', () => {
  it('translates a known code', () => {
    expect(show('export_failed')).toBe(messages.Settings.errors.export_failed);
  });

  it('tells the owner of an old session to sign in again', () => {
    expect(show('reauthentication_needed')).toMatch(/vuelve a iniciar sesión/i);
  });

  it.each(['mfa_required', 'relation "private.x" does not exist'])(
    'shows the generic text for %s',
    (code) => {
      expect(show(code)).toBe(messages.Settings.errors.generic);
    },
  );

  it('shows nothing without an error', () => {
    expect(show(undefined)).toBe('');
  });
});
