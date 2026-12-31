import { describe, expect, it } from 'vitest';

import en from '../../../../../messages/en.json';
import es from '../../../../../messages/es.json';
import fr from '../../../../../messages/fr.json';
import pt from '../../../../../messages/pt.json';

// next-intl shows the raw key when a code has no text.
describe.each(Object.entries({ en, es, fr, pt }))('auth error texts in %s', (_locale, messages) => {
  it.each(['captcha_failed', 'reauthentication_needed', 'current_password_required'])(
    'explains %s',
    (code) => {
      expect(messages.Auth.errors).toHaveProperty(code, expect.stringMatching(/\S/));
    },
  );
});
