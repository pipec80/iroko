import type { MetadataRoute } from 'next';

import { env } from '@/env';
import { buildRobots } from '@/lib/seo/public-routes';

export default function robots(): MetadataRoute.Robots {
  return buildRobots(env.SITE_URL);
}
