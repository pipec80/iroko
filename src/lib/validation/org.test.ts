import { describe, expect, it } from 'vitest';

import { updateOrgInfoSchema } from './org';

const base = { name: 'Acme', website: '' };

describe('updateOrgInfoSchema country', () => {
  it('should accept an ISO code or no country', () => {
    expect(updateOrgInfoSchema.safeParse({ ...base, country: 'CL' }).success).toBe(true);
    expect(updateOrgInfoSchema.safeParse({ ...base, country: '' }).success).toBe(true);
  });

  it('should reject free text and unknown codes', () => {
    for (const country of ['Chile', 'ZZ', 'cl']) {
      const result = updateOrgInfoSchema.safeParse({ ...base, country });
      expect(result.success).toBe(false);
      expect(result.error?.issues[0]?.message).toBe('country_invalid');
    }
  });
});
