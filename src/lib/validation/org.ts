import { z } from 'zod';

import { isCountryCode } from '@/lib/countries';

import { websiteSchema } from './website-schema';

/** Schema de validación para "Información de la organización" en org/settings. */
export const updateOrgInfoSchema = z.object({
  name: z.string().trim().min(1, 'name_required').max(100, 'name_too_long'),
  website: websiteSchema('website_invalid', 300, 'website_too_long'),
  country: z
    .string()
    .trim()
    .refine((value) => value === '' || isCountryCode(value), 'country_invalid'),
});

export type UpdateOrgInfoInput = z.infer<typeof updateOrgInfoSchema>;
