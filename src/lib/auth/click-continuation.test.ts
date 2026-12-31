import { describe, expect, it } from 'vitest';

import { resolveClickContinuation } from './click-continuation';

const SITE_URL = 'https://www.example.com';
const TOKEN = 'a'.repeat(64);

function confirmUrl(locale: string, next: string, origin = SITE_URL): string {
  return `${origin}/${locale}/auth/confirm?next=${encodeURIComponent(next)}`;
}

describe('resolveClickContinuation — recovery', () => {
  it('uses the locale of the app-issued redirect_to', () => {
    expect(
      resolveClickContinuation({
        type: 'recovery',
        redirectTo: confirmUrl('pt', '/pt/reset-password'),
        locale: 'es',
        siteUrl: SITE_URL,
      }),
    ).toEqual({ locale: 'pt', next: '/pt/reset-password' });
  });

  it('always lands on reset-password, ignoring other next values', () => {
    expect(
      resolveClickContinuation({
        type: 'recovery',
        redirectTo: confirmUrl('en', '/en/dashboard'),
        next: '/en/dashboard',
        locale: 'es',
        siteUrl: SITE_URL,
      }),
    ).toEqual({ locale: 'en', next: '/en/reset-password' });
  });

  it.each([
    ['missing redirect_to', undefined],
    ['foreign origin', confirmUrl('en', '/en/reset-password', 'https://evil.example')],
    ['unexpected path', `${SITE_URL}/en/login`],
    ['unknown locale', confirmUrl('de', '/de/reset-password')],
    ['invalid URL', 'not a url'],
  ])('falls back to the page locale on %s', (_label, redirectTo) => {
    expect(
      resolveClickContinuation({ type: 'recovery', redirectTo, locale: 'fr', siteUrl: SITE_URL }),
    ).toEqual({ locale: 'fr', next: '/fr/reset-password' });
  });

  it('repairs links that carry a locale-less next (already-sent Cloud emails)', () => {
    expect(
      resolveClickContinuation({
        type: 'recovery',
        next: '/reset-password',
        locale: 'es',
        siteUrl: SITE_URL,
      }),
    ).toEqual({ locale: 'es', next: '/es/reset-password' });
  });
});

describe('resolveClickContinuation — signup and magic link', () => {
  it('keeps a valid invitation continuation from redirect_to', () => {
    const invitation = `/en/auth/accept-invitation?token=${TOKEN}`;
    expect(
      resolveClickContinuation({
        type: 'signup',
        redirectTo: confirmUrl('en', invitation),
        locale: 'es',
        siteUrl: SITE_URL,
      }),
    ).toEqual({ locale: 'en', next: invitation });
  });

  it('drops a non-invitation continuation but keeps the redirect locale', () => {
    expect(
      resolveClickContinuation({
        type: 'magiclink',
        redirectTo: confirmUrl('pt', '/pt/dashboard'),
        locale: 'es',
        siteUrl: SITE_URL,
      }),
    ).toEqual({ locale: 'pt', next: undefined });
  });

  it('keeps the query next when redirect_to is foreign', () => {
    expect(
      resolveClickContinuation({
        type: 'signup',
        redirectTo: confirmUrl('pt', '/pt/dashboard', 'https://evil.example'),
        next: '/es/dashboard',
        locale: 'es',
        siteUrl: SITE_URL,
      }),
    ).toEqual({ locale: 'es', next: '/es/dashboard' });
  });
});

describe('resolveClickContinuation — other types', () => {
  it('passes the query next through for invite', () => {
    expect(
      resolveClickContinuation({
        type: 'invite',
        redirectTo: confirmUrl('en', '/en/dashboard'),
        next: '/dashboard',
        locale: 'es',
        siteUrl: SITE_URL,
      }),
    ).toEqual({ locale: 'es', next: '/dashboard' });
  });

  it('continues an email change in the requested locale using the fixed confirmation destination', () => {
    expect(
      resolveClickContinuation({
        type: 'email_change',
        redirectTo: `${SITE_URL}/pt/auth/confirm`,
        locale: 'es',
        siteUrl: SITE_URL,
      }),
    ).toEqual({ locale: 'pt', next: undefined });
  });

  it('keeps previously sent email change links on the current locale', () => {
    expect(
      resolveClickContinuation({
        type: 'email_change',
        next: '/dashboard/account',
        locale: 'fr',
        siteUrl: SITE_URL,
      }),
    ).toEqual({ locale: 'fr', next: '/dashboard/account' });
  });
});
