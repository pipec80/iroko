import { expect, it } from 'vitest';

import { posthogHosts } from '../posthog-hosts';

it.each([
  ['https://us.i.posthog.com', 'https://us-assets.i.posthog.com', 'https://us.posthog.com'],
  ['https://eu.i.posthog.com/', 'https://eu-assets.i.posthog.com', 'https://eu.posthog.com'],
])('derives the PostHog Cloud hosts of %s', (host, assets, ui) => {
  expect(posthogHosts(host)).toEqual({ ingest: host.replace(/\/$/, ''), assets, ui });
});

it('uses a self-hosted instance for everything, keeping its path', () => {
  const host = 'https://analytics.example.com/posthog';
  expect(posthogHosts(`${host}/`)).toEqual({ ingest: host, assets: host, ui: host });
});
