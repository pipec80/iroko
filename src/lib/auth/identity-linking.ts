import { createHmac, timingSafeEqual } from 'node:crypto';

const FRESHNESS_SECONDS = 600;
const INTERACTIVE_METHODS = new Set(['password', 'oauth', 'otp', 'magiclink']);

type IdentityClaims = {
  sub?: unknown;
  session_id?: unknown;
  aal?: unknown;
  amr?: readonly unknown[];
  is_anonymous?: unknown;
  app_metadata?: Record<string, unknown>;
};

type Identity = {
  provider: string;
  identity_data?: Record<string, unknown>;
};

type IdentitySession = { userId: string; sessionId: string };

function currentTime() {
  return Math.floor(Date.now() / 1000);
}

/** Accepts a recent interactive Auth event bound to this session, including AAL2 when enrolled. */
export function getRecentIdentitySession(
  claims: IdentityClaims | undefined,
  now = currentTime(),
): IdentitySession | null {
  if (
    !claims ||
    typeof claims.sub !== 'string' ||
    !claims.sub ||
    typeof claims.session_id !== 'string' ||
    !claims.session_id ||
    claims.is_anonymous === true ||
    claims.app_metadata?.impersonated_by ||
    (claims.aal !== 'aal1' && claims.aal !== 'aal2')
  )
    return null;

  const metadata = claims.app_metadata;
  const providers: unknown[] = Array.isArray(metadata?.providers) ? metadata.providers : [];
  if (
    providers.some((provider) => typeof provider === 'string' && provider.startsWith('sso:')) ||
    (metadata?.mfa_enrolled === true && claims.aal !== 'aal2')
  )
    return null;

  if (!Array.isArray(claims.amr)) return null;
  const recent = claims.amr.some((event: unknown) => {
    if (!event || typeof event !== 'object' || !('method' in event) || !('timestamp' in event))
      return false;
    return (
      typeof event.method === 'string' &&
      INTERACTIVE_METHODS.has(event.method) &&
      typeof event.timestamp === 'number' &&
      Number.isSafeInteger(event.timestamp) &&
      event.timestamp <= now &&
      now - event.timestamp <= FRESHNESS_SECONDS
    );
  });

  return recent ? { userId: claims.sub, sessionId: claims.session_id } : null;
}

/** Requires a verified email login before removing the Google credential. */
export function canUnlinkGoogle(
  identities: readonly Identity[],
  confirmedEmail: string | null,
): boolean {
  if (!confirmedEmail || !identities.some((identity) => identity.provider === 'google'))
    return false;
  return identities.some(
    ({ provider, identity_data: data }) =>
      provider === 'email' &&
      typeof data?.email === 'string' &&
      data.email.toLowerCase() === confirmedEmail.toLowerCase() &&
      data.email_verified !== false,
  );
}

function signature(session: IdentitySession, secret: string, expires: number) {
  return createHmac('sha256', Buffer.from(secret, 'hex'))
    .update(JSON.stringify(['iroko-link-google', session.userId, session.sessionId, expires]))
    .digest();
}

/** The callback receives only an expiry and a MAC bound to account and browser session. */
export function signLinkIntent(
  session: IdentitySession,
  secret: string,
  now = currentTime(),
): string {
  const expires = now + FRESHNESS_SECONDS;
  return `${expires}.${signature(session, secret, expires).toString('hex')}`;
}

export function verifyLinkIntent(
  intent: string,
  session: IdentitySession,
  secret: string,
  now = currentTime(),
): boolean {
  const parts = /^(\d{1,12})\.([0-9a-f]{64})$/.exec(intent);
  if (!parts?.[2]) return false;
  const expires = Number(parts[1]);
  if (expires <= now || expires - now > FRESHNESS_SECONDS) return false;
  return timingSafeEqual(Buffer.from(parts[2], 'hex'), signature(session, secret, expires));
}
