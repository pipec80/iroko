import { describe, expect, it } from 'vitest';

import { normalizeWebsite, stripWebsiteScheme } from './website';
import { websiteSchema } from './website-schema';

describe('normalizeWebsite', () => {
  it('should add https when the user types only the domain', () => {
    expect(normalizeWebsite('example.com')).toBe('https://example.com');
  });

  it('should keep the path when the domain has one', () => {
    expect(normalizeWebsite('example.com/iroko-qa')).toBe('https://example.com/iroko-qa');
  });

  it('should replace a pasted http scheme with https', () => {
    expect(normalizeWebsite('HTTP://example.com')).toBe('https://example.com');
  });

  it('should keep an https URL as is', () => {
    expect(normalizeWebsite('https://example.com')).toBe('https://example.com');
  });

  it('should treat blank input as cleared', () => {
    expect(normalizeWebsite('   ')).toBe('');
  });

  it('should reject text that is not a domain', () => {
    expect(normalizeWebsite('not a url')).toBeNull();
  });

  it('should reject a host without a dot', () => {
    expect(normalizeWebsite('localhost')).toBeNull();
  });

  it('should reject other schemes', () => {
    expect(normalizeWebsite('javascript:alert(1)')).toBeNull();
    expect(normalizeWebsite('mailto:team@example.com')).toBeNull();
  });

  it('should keep a domain with a port', () => {
    expect(normalizeWebsite('example.com:8080')).toBe('https://example.com:8080');
    expect(normalizeWebsite('https://example.com:8080/docs')).toBe('https://example.com:8080/docs');
  });
});

describe('websiteSchema', () => {
  it('should apply the length limit to the stored URL', () => {
    const schema = websiteSchema('invalid', 30, 'too_long');
    expect(schema.safeParse('a'.repeat(18) + '.com').success).toBe(true);
    const result = schema.safeParse('a'.repeat(23) + '.com');
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toBe('too_long');
  });
});

describe('stripWebsiteScheme', () => {
  it('should show a stored URL without its scheme', () => {
    expect(stripWebsiteScheme('https://example.com/a')).toBe('example.com/a');
  });

  it('should leave a bare domain unchanged', () => {
    expect(stripWebsiteScheme('example.com')).toBe('example.com');
  });
});
