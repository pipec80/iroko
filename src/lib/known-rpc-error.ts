/** Raised by every platform-admin RPC when the caller lacks the role or the second factor. */
export const PLATFORM_ADMIN_ERRORS = ['not_platform_admin', 'mfa_required'] as const;

/** Keeps SQL text out of the browser: only an exact listed code passes, so callers must log the rest. */
export function knownRpcError<Known extends string, Fallback extends string>(
  error: { message?: string } | null,
  known: readonly Known[],
  fallback: Fallback,
): Known | Fallback {
  return known.find((code) => code === error?.message) ?? fallback;
}
