import type { MetadataRoute } from 'next';

import { appConfig } from '@/config/app.config';
import { env } from '@/env';
import { PUBLIC_PATHS, buildSitemap } from '@/lib/seo/public-routes';

export default function sitemap(): MetadataRoute.Sitemap {
  return buildSitemap(
    env.SITE_URL,
    PUBLIC_PATHS.filter((path) => path !== '/pricing' || appConfig.features.billing),
  );
}
