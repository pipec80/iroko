import { afterEach, expect, it, vi } from 'vitest';

import { deploymentEnvironment } from '../deployment-environment';

afterEach(() => vi.unstubAllEnvs());

it.each([
  { vercel: 'production', app: undefined, expected: 'production' },
  { vercel: 'preview', app: 'production', expected: 'preview' },
  { vercel: undefined, app: 'production', expected: 'production' },
  { vercel: undefined, app: undefined, expected: 'local' },
  { vercel: '', app: '', expected: 'local' },
])('resolves $expected from Vercel=$vercel and app=$app', ({ vercel, app, expected }) => {
  vi.stubEnv('NEXT_PUBLIC_VERCEL_ENV', vercel);
  vi.stubEnv('NEXT_PUBLIC_APP_ENV', app);
  expect(deploymentEnvironment()).toBe(expected);
});
