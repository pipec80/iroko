import { beforeEach, expect, it, vi } from 'vitest';

const env = vi.hoisted(() => ({
  SITE_URL: 'https://www.example.com',
  VERCEL_ENV: undefined as string | undefined,
}));
vi.mock('@/env', () => ({ env }));

import { publicOrigin } from '../public-origin';

beforeEach(() => {
  env.VERCEL_ENV = undefined;
});

it('uses SITE_URL behind a proxy, where the request carries the Node.js address', () => {
  expect(publicOrigin(new Request('https://localhost:3000/es'))).toBe('https://www.example.com');
});

it('keeps the request origin on Vercel, so previews stay on their own host', () => {
  env.VERCEL_ENV = 'preview';
  expect(publicOrigin(new Request('https://preview.example.app/es'))).toBe(
    'https://preview.example.app',
  );
});
