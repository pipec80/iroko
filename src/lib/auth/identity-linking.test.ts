import { describe, expect, it } from 'vitest';

import {
  canUnlinkGoogle,
  getRecentIdentitySession,
  signLinkIntent,
  verifyLinkIntent,
} from './identity-linking';

const now = 1_800_000_000;
const secret = 'd'.repeat(64);
const claims = {
  sub: 'fixture-user',
  session_id: 'fixture-session',
  aal: 'aal1',
  amr: [{ method: 'password', timestamp: now - 30 }],
};
const session = { userId: claims.sub, sessionId: claims.session_id };

describe('identity mutation session', () => {
  it('uses the signed authentication time and session instead of the age of a refreshed token', () => {
    expect(getRecentIdentitySession(claims, now)).toEqual(session);
    expect(
      getRecentIdentitySession(
        { ...claims, amr: [{ method: 'password', timestamp: now - 601 }] },
        now,
      ),
    ).toBeNull();
    expect(getRecentIdentitySession({ ...claims, amr: ['password'] }, now)).toBeNull();
  });

  it('requires AAL2 for enrolled users and disallows impersonated or SAML sessions', () => {
    const enrolled = { ...claims, app_metadata: { mfa_enrolled: true } };
    expect(getRecentIdentitySession(enrolled, now)).toBeNull();
    expect(getRecentIdentitySession({ ...enrolled, aal: 'aal2' }, now)).toEqual(session);
    expect(
      getRecentIdentitySession({ ...claims, app_metadata: { impersonated_by: 'actor' } }, now),
    ).toBeNull();
    expect(
      getRecentIdentitySession(
        { ...claims, app_metadata: { providers: ['email', 'sso:example'] } },
        now,
      ),
    ).toBeNull();
  });

  it('rejects SAML when only the primary provider is present', () => {
    expect(
      getRecentIdentitySession({ ...claims, app_metadata: { provider: 'sso:example' } }, now),
    ).toBeNull();
  });
});

describe('Google unlink fallback', () => {
  const google = { provider: 'google', identity_data: { email: 'same@example.test' } };
  const email = { provider: 'email', identity_data: { email: 'same@example.test' } };

  it('requires another usable login for this confirmed email address', () => {
    expect(canUnlinkGoogle([google], 'same@example.test')).toBe(false);
    expect(canUnlinkGoogle([google, email], null)).toBe(false);
    expect(canUnlinkGoogle([google, email], 'other@example.test')).toBe(false);
    expect(canUnlinkGoogle([google, email], 'SAME@example.test')).toBe(true);
  });
});

describe('link callback intent', () => {
  it('expires and rejects a different account, browser session or changed signature', () => {
    const intent = signLinkIntent(session, secret, now);
    expect(verifyLinkIntent(intent, session, secret, now + 30)).toBe(true);
    expect(verifyLinkIntent(intent, session, secret, now + 601)).toBe(false);
    expect(verifyLinkIntent(intent, { ...session, sessionId: 'other-session' }, secret, now)).toBe(
      false,
    );
    expect(verifyLinkIntent(intent, { ...session, userId: 'other-user' }, secret, now)).toBe(false);
    expect(verifyLinkIntent(intent + 'a', session, secret, now)).toBe(false);
  });
});
