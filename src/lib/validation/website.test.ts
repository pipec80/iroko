import { describe, expect, it } from 'vitest';

import { normalizeWebsite, stripWebsiteScheme } from './website';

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
