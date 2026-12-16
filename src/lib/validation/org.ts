import { z } from 'zod';

import { websiteSchema } from './website-schema';

/** Schema de validación para "Información de la organización" en org/settings. */
export const updateOrgInfoSchema = z.object({
  name: z.string().trim().min(1, 'name_required').max(100, 'name_too_long'),
  website: websiteSchema('website_invalid', 300, 'website_too_long'),
  country: z.string().trim().max(100, 'country_too_long'),
});

export type UpdateOrgInfoInput = z.infer<typeof updateOrgInfoSchema>;
