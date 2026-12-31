export const DEFAULT_POSTHOG_HOST = 'https://us.i.posthog.com';

/** PostHog Cloud splits ingest, assets and UI per region; self-hosted serves all from one host. */
export function posthogHosts(host: string): { ingest: string; assets: string; ui: string } {
  const ingest = host.replace(/\/+$/, '');
  const region = /^https:\/\/(us|eu)\.i\.posthog\.com$/.exec(ingest)?.[1];
  if (!region) return { ingest, assets: ingest, ui: ingest };
  return {
    ingest,
    assets: `https://${region}-assets.i.posthog.com`,
    ui: `https://${region}.posthog.com`,
  };
}
