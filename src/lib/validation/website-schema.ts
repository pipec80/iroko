import { z } from 'zod';

import { normalizeWebsite } from './website';

/**
 * Optional website field: accepts a bare domain and yields `''` or an https URL.
 * `max` applies to the stored URL, scheme included, so it matches the database limit.
 */
export function websiteSchema(invalidMessage: string, max: number, tooLongMessage?: string) {
  return z
    .string()
    .trim()
    .transform((value, ctx) => {
      const normalized = normalizeWebsite(value);
      if (normalized === null) {
        ctx.addIssue({ code: 'custom', message: invalidMessage });
        return z.NEVER;
      }
      if (normalized.length > max) {
        ctx.addIssue({ code: 'custom', message: tooLongMessage ?? invalidMessage });
        return z.NEVER;
      }
      return normalized;
    });
}
