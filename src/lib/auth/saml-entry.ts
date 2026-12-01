import { invitationReturn } from '@/lib/auth/invitation-return';

/** GoTrue separates SAML identities using provider names prefixed with sso:. */
export function isSamlProvider(provider: unknown): provider is string {
  return typeof provider === 'string' && provider.startsWith('sso:');
}

export function hasSamlProvider(metadata: Record<string, unknown> | undefined): boolean {
  return (
    isSamlProvider(metadata?.provider) ||
    (Array.isArray(metadata?.providers) && metadata.providers.some(isSamlProvider))
  );
}

export function samlInvitation(next: unknown, locale: string) {
  const path = invitationReturn(next, locale);
  if (!path) return null;
  const token = new URLSearchParams(path.split('?')[1]).get('token');
  return token ? { path, token } : null;
}
