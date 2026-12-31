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
  'billing',
  'login',
  'signup',
  'sso',
  'forgot-password',
  'reset-password',
  'confirmation',
];

/** Keep the response's indexing policy aligned with the private roots in robots.txt. */
export function isPrivateIndexingPath(pathname: string): boolean {
  const [, firstSegment, secondSegment] = pathname.split('/', 3);
  const locales: readonly string[] = routing.locales;
  const root = firstSegment && locales.includes(firstSegment) ? secondSegment : firstSegment;
  return root !== undefined && PRIVATE_ROOTS.includes(root);
}

function localizedUrls(path: PublicPath, base = ''): Record<string, string> {
  return Object.fromEntries(routing.locales.map((locale) => [locale, `${base}/${locale}${path}`]));
}

/** Relative canonical and hreflang links; the root layout's `metadataBase` makes them absolute. */
export function localizedAlternates(path: PublicPath, locale: string) {
  return {
    canonical: `/${locale}${path}`,
    languages: { ...localizedUrls(path), 'x-default': `/${routing.defaultLocale}${path}` },
  } satisfies NonNullable<Metadata['alternates']>;
}

export function buildSitemap(
  origin: string,
  paths: readonly PublicPath[] = PUBLIC_PATHS,
): MetadataRoute.Sitemap {
  return routing.locales.flatMap((locale) =>
    paths.map((path) => ({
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
