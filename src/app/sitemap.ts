import type { MetadataRoute } from 'next';

import { env } from '@/env';
import { buildSitemap } from '@/lib/seo/public-routes';

export default function sitemap(): MetadataRoute.Sitemap {
  return buildSitemap(env.SITE_URL);
}
