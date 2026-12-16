const SCHEME_PATTERN = /^https?:\/\//i;
// A scheme such as `mailto:`; `host:8080` is a port, not a scheme.
const OTHER_SCHEME_PATTERN = /^[a-z][a-z0-9+.-]*:(?!\d+(?:[/?#]|$))/i;

/** Removes a leading http(s):// so the input shows only what the user types. */
export function stripWebsiteScheme(value: string): string {
  return value.trim().replace(SCHEME_PATTERN, '');
}

/**
 * Turns a domain typed with or without scheme into a stored https URL.
 *
 * @returns `''` for blank input, the https URL, or `null` when it is not a public domain
 */
export function normalizeWebsite(input: string): string | null {
  const bare = stripWebsiteScheme(input);
  if (bare === '') return '';
  if (OTHER_SCHEME_PATTERN.test(bare) || /\s/.test(bare)) return null;

  let url: URL;
  try {
    url = new URL(`https://${bare}`);
  } catch {
    return null;
  }
  if (!url.hostname.includes('.') || url.username || url.password) return null;

  return `https://${bare}`;
}
