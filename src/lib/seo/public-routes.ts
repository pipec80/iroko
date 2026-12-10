import type { Metadata, MetadataRoute } from 'next';

import { routing } from '@/i18n/routing-config';

/** Indexable marketing pages, without locale prefix. Everything else stays out of search. */
export const PUBLIC_PATHS = [
  '',
  '/product',
  '/solutions',
  '/pricing',
  '/contact',
  '/legal/terms',
  '/legal/privacy',
] as const;

export type PublicPath = (typeof PUBLIC_PATHS)[number];

const PRIVATE_ROOTS = [
  'api',
  'dashboard',
  'auth',
  'login',
  'signup',
  'forgot-password',
  'reset-password',
  'confirmation',
];

function localizedUrls(path: PublicPath, base = ''): Record<string, string> {
  return Object.fromEntries(routing.locales.map((locale) => [locale, `${base}/${locale}${path}`]));
}

/** Relative canonical and hreflang links; the root layout's `metadataBase` makes them absolute. */
export function localizedAlternates(
  path: PublicPath,
  locale: string,
): NonNullable<Metadata['alternates']> {
  return {
    canonical: `/${locale}${path}`,
    languages: { ...localizedUrls(path), 'x-default': `/${routing.defaultLocale}${path}` },
  };
}

/** Builds a page's `generateMetadata` that only contributes canonical and hreflang links. */
export function publicPageMetadata(path: PublicPath) {
  return async ({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> => {
    const { locale } = await params;
    return { alternates: localizedAlternates(path, locale) };
  };
}

export function buildSitemap(origin: string): MetadataRoute.Sitemap {
  return routing.locales.flatMap((locale) =>
    PUBLIC_PATHS.map((path) => ({
      url: `${origin}/${locale}${path}`,
      alternates: { languages: localizedUrls(path, origin) },
    })),
  );
}

export function buildRobots(origin: string): MetadataRoute.Robots {
  const disallow = PRIVATE_ROOTS.flatMap((root) => [
    `/${root}`,
    ...routing.locales.map((locale) => `/${locale}/${root}`),
  ]);
  return {
    rules: { userAgent: '*', allow: '/', disallow },
    sitemap: `${origin}/sitemap.xml`,
  };
}
