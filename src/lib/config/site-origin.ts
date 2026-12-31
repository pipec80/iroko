/** Origin used when no deployment provides SITE_URL (local development and tests). */
export const LOCAL_SITE_ORIGIN = 'http://localhost:3000';

const SITE_ORIGIN_ERROR =
  'SITE_URL must be an absolute HTTP(S) origin without path, query or credentials';

/**
 * Normalizes SITE_URL to a bare origin so `${origin}/path` never produces `//`.
 *
 * @throws {Error} when the value has credentials, a path, a query or a fragment.
 */
export function parseSiteOrigin(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(SITE_ORIGIN_ERROR);
  }
  const isHttp = url.protocol === 'http:' || url.protocol === 'https:';
  const hasExtras = url.username || url.password || url.pathname !== '/' || url.search || url.hash;
  if (!isHttp || hasExtras) throw new Error(SITE_ORIGIN_ERROR);
  return url.origin;
}

export function isSiteOrigin(value: string): boolean {
  try {
    parseSiteOrigin(value);
    return true;
  } catch {
    return false;
  }
}

/** False when the origin is absent or malformed. */
export function isHttpsOrigin(origin: string | undefined): boolean {
  return origin !== undefined && isSiteOrigin(origin) && new URL(origin).protocol === 'https:';
}
