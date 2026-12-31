import { env } from '@/env';

/** Off Vercel, `next start` fills request.url with its own address, not the one the browser used. */
export function publicOrigin(request: Request): string {
  return env.VERCEL_ENV ? new URL(request.url).origin : env.SITE_URL;
}
