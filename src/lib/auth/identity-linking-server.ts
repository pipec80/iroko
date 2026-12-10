import 'server-only';

import { env } from '@/env';

/** Manual identity mutations are only offered with a separate private Auth origin. */
export function getIdentityLinkingConfig() {
  if (
    env.AUTH_IDENTITY_LINKING_ENABLED !== 'true' ||
    !env.AUTH_IDENTITY_LINKING_INTERNAL_URL ||
    !env.AUTH_IDENTITY_LINKING_STATE_SECRET
  )
    return null;

  const privateUrl = new URL(env.AUTH_IDENTITY_LINKING_INTERNAL_URL);
  const publicUrl = new URL(env.NEXT_PUBLIC_SUPABASE_URL);
  if (
    privateUrl.origin === publicUrl.origin ||
    privateUrl.username ||
    privateUrl.password ||
    privateUrl.search ||
    privateUrl.hash ||
    privateUrl.pathname !== '/' ||
    (privateUrl.protocol !== 'https:' &&
      !(
        env.LOCAL_VALIDATION === 'true' &&
        privateUrl.protocol === 'http:' &&
        ['127.0.0.1', 'localhost', '[::1]'].includes(privateUrl.hostname)
      ))
  )
    return null;

  const authFetch: typeof fetch = (input, init) => {
    const request = new Request(input, init);
    const target = new URL(request.url);
    if (
      target.origin === publicUrl.origin &&
      target.pathname.startsWith('/auth/v1/user/identities/')
    ) {
      const forwarded = new Request(new URL(target.pathname + target.search, privateUrl), request);
      return fetch(forwarded, { redirect: 'error' });
    }
    return fetch(request);
  };

  return { authFetch, stateSecret: env.AUTH_IDENTITY_LINKING_STATE_SECRET };
}
