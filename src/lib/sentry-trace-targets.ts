/** Sentry matches substrings by default. Bound each configured destination to its HTTP origin. */
export function sentryTraceOriginTargets(...urls: (string | undefined)[]): RegExp[] {
  const targets: RegExp[] = [];
  for (const url of urls) {
    if (!url) continue;
    try {
      const { origin, protocol } = new URL(url);
      if (protocol !== 'http:' && protocol !== 'https:') continue;
      const escaped = origin.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&');
      targets.push(new RegExp('^' + escaped + '(?:[/?#]|$)'));
    } catch {
      // Invalid optional configuration cannot widen the allowed destinations.
    }
  }
  return targets;
}
