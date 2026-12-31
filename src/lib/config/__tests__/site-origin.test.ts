import { describe, expect, it } from 'vitest';

import { LOCAL_SITE_ORIGIN, isHttpsOrigin, isSiteOrigin, parseSiteOrigin } from '../site-origin';

describe('parseSiteOrigin', () => {
  it('returns the bare origin, dropping a trailing slash', () => {
    expect(parseSiteOrigin('https://www.example.com/')).toBe('https://www.example.com');
    expect(parseSiteOrigin('https://www.example.com')).toBe('https://www.example.com');
    expect(parseSiteOrigin(LOCAL_SITE_ORIGIN)).toBe('http://localhost:3000');
  });

  it.each([
    'not-a-url',
    'ftp://www.example.com',
    'https://www.example.com/es',
    'https://www.example.com/?ref=1',
    'https://www.example.com/#top',
    'https://user:pass@www.example.com',
  ])('rejects %s', (value) => {
    expect(() => parseSiteOrigin(value)).toThrow(/SITE_URL/);
    expect(isSiteOrigin(value)).toBe(false);
  });

  it('accepts valid origins through isSiteOrigin', () => {
    expect(isSiteOrigin('https://www.example.com')).toBe(true);
  });
});

describe('isHttpsOrigin', () => {
  it.each([
    ['https://www.example.com', true],
    ['http://localhost:3000', false],
    ['not-a-url', false],
    [undefined, false],
  ])('classifies %s as %s', (origin, expected) => {
    expect(isHttpsOrigin(origin)).toBe(expected);
  });
});
