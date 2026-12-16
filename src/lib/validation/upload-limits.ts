/**
 * Vercel rejects Function request bodies above 4.5 MB before the app runs, so
 * the browser receives a platform error instead of a typed action result.
 */
export const VERCEL_FUNCTION_BODY_LIMIT_BYTES = 4_500_000;

/** Bytes allowed for form fields other than the uploaded file. */
export const MAX_UPLOAD_EXTRA_FIELD_BYTES = 256 * 1024;

/**
 * Shared file ceiling for uploads sent through Server Actions. Together with the
 * extra-field allowance it stays below the Vercel body limit; Storage buckets may allow more.
 */
export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;

/** Reserve transport headroom for multipart metadata and reject hidden large fields. */
export function hasOversizedUploadFields(formData: FormData, fileField: string): boolean {
  let otherBytes = 0;
  let primarySeen = false;
  for (const [name, value] of formData) {
    if (name === fileField && !primarySeen) {
      primarySeen = true;
      continue;
    }
    otherBytes +=
      typeof value === 'string' ? new TextEncoder().encode(value).byteLength : value.size;
    if (otherBytes > MAX_UPLOAD_EXTRA_FIELD_BYTES) return true;
  }
  return false;
}
