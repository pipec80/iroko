import { z } from 'zod';

import { normalizeWebsite } from './website';

/** Optional website field: accepts a bare domain and yields `''` or an https URL. */
export function websiteSchema(invalidMessage: string, max: number, tooLongMessage?: string) {
  return z
    .string()
    .trim()
    .max(max, tooLongMessage)
    .transform((value, ctx) => {
      const normalized = normalizeWebsite(value);
      if (normalized === null) {
        ctx.addIssue({ code: 'custom', message: invalidMessage });
        return z.NEVER;
      }
      return normalized;
    });
}
