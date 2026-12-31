import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { NextConfig } from 'next';

vi.mock('@sentry/nextjs/config', () => ({ withSentryConfig: (config: unknown) => config }));
vi.mock('@next/bundle-analyzer', () => ({ default: () => (config: unknown) => config }));
vi.mock('next-intl/plugin', () => ({ default: () => (config: unknown) => config }));

const GOOGLE_AVATARS = 'https://lh3.googleusercontent.com/**';

/** Loads the real config and writes each allowed image source as one address. */
async function allowedImageSources(supabaseUrl: string | undefined): Promise<string[]> {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', supabaseUrl);
  const { default: config } = (await import('../../../next.config')) as unknown as {
    default: NextConfig;
  };
  return (config.images?.remotePatterns ?? []).map(({ protocol, hostname, port, pathname }) => {
    const host = port ? `${hostname}:${port}` : hostname;
    return `${protocol?.replace(':', '')}://${host}${pathname}`;
  });
}

beforeEach(() => vi.resetModules());
afterEach(() => vi.unstubAllEnvs());

describe('remote image hosts', () => {
  it.each(['https://project.supabase.co', 'http://127.0.0.1:54321'])(
    'allows only the storage of %s and Google avatars',
    async (supabaseUrl) => {
      const sources = await allowedImageSources(supabaseUrl);

      expect(sources.toSorted()).toEqual(
        [`${supabaseUrl}/storage/v1/object/public/**`, GOOGLE_AVATARS].toSorted(),
      );
    },
  );

  it('still loads when the project address is not configured', async () => {
    const missing: undefined = undefined;

    expect(await allowedImageSources(missing)).toEqual([GOOGLE_AVATARS]);
  });
});
