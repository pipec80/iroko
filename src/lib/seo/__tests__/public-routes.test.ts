import { describe, expect, it } from 'vitest';

import { PUBLIC_PATHS, buildRobots, buildSitemap, localizedAlternates } from '../public-routes';

const ORIGIN = 'https://www.example.com';
const LOCALES = ['en', 'es', 'pt', 'fr'];

describe('buildSitemap', () => {
  const entries = buildSitemap(ORIGIN);
  const urls = entries.map((entry) => entry.url);

  it('lists every public page once per locale on the SITE_URL origin', () => {
    expect(urls).toHaveLength(LOCALES.length * PUBLIC_PATHS.length);
    expect(new Set(urls).size).toBe(urls.length);
    for (const locale of LOCALES) {
      for (const path of PUBLIC_PATHS) expect(urls).toContain(`${ORIGIN}/${locale}${path}`);
    }
  });

  it('lists only the pages it is given', () => {
    const withoutPricing = buildSitemap(
      ORIGIN,
      PUBLIC_PATHS.filter((path) => path !== '/pricing'),
    );
    expect(withoutPricing.some(({ url }) => url.endsWith('/pricing'))).toBe(false);
    expect(withoutPricing).toHaveLength(LOCALES.length * (PUBLIC_PATHS.length - 1));
  });

  it('never exposes private, Auth or loopback URLs', () => {
    expect(
      urls.every((url) => !/dashboard|login|signup|confirmation|reset-password|\/auth\//.test(url)),
    ).toBe(true);
    expect(urls.every((url) => url.startsWith(`${ORIGIN}/`))).toBe(true);
  });

  it('links each entry to its locale alternates', () => {
    const pricing = entries.find((entry) => entry.url === `${ORIGIN}/es/pricing`);
    expect(pricing?.alternates?.languages).toEqual({
      en: `${ORIGIN}/en/pricing`,
      es: `${ORIGIN}/es/pricing`,
      pt: `${ORIGIN}/pt/pricing`,
      fr: `${ORIGIN}/fr/pricing`,
    });
  });
});

describe('buildRobots', () => {
  const robots = buildRobots(ORIGIN);

  it('points to the sitemap on the SITE_URL origin', () => {
    expect(robots.sitemap).toBe(`${ORIGIN}/sitemap.xml`);
  });

  it('disallows private roots with and without locale prefix', () => {
    const rules = Array.isArray(robots.rules) ? robots.rules[0] : robots.rules;
    expect(rules?.allow).toBe('/');
    expect(rules?.disallow).toEqual(
      expect.arrayContaining([
        '/dashboard',
        '/es/dashboard',
        '/fr/login',
        '/api',
        '/en/auth',
        '/pt/billing',
        '/es/sso',
      ]),
    );
  });
});

describe('localizedAlternates', () => {
  it('builds a canonical for the current locale and hreflang for all locales', () => {
    expect(localizedAlternates('/pricing', 'fr')).toEqual({
      canonical: '/fr/pricing',
      languages: {
        en: '/en/pricing',
        es: '/es/pricing',
        pt: '/pt/pricing',
        fr: '/fr/pricing',
        'x-default': '/es/pricing',
      },
    });
  });

  it('handles the localized home page', () => {
    expect(localizedAlternates('', 'en').canonical).toBe('/en');
  });
});
