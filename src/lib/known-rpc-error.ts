/** Raised by every platform-admin RPC when the caller lacks the role or the second factor. */
export const PLATFORM_ADMIN_ERRORS = ['not_platform_admin', 'mfa_required'] as const;

/**
 * Maps a database error to a code the browser may see. Only an exact match with
 * a listed code passes; anything else (constraint names, SQL text) becomes the
 * fallback, so callers must log `error.code` and `error.message` themselves.
 */
export function knownRpcError<Known extends string, Fallback extends string>(
  error: { message?: string } | null,
  known: readonly Known[],
  fallback: Fallback,
): Known | Fallback {
  return known.find((code) => code === error?.message) ?? fallback;
}
