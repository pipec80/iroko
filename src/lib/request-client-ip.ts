import { isIP } from 'node:net';

import { env } from '@/env';
import { isLocalValidation } from '@/lib/local-validation';
import { logger } from '@/lib/logger';

const MAX_IP_HEADER_LENGTH = 128;

function normalizeIp(value: string | null): string | null {
  if (!value || value.length > MAX_IP_HEADER_LENGTH || value.includes('%') || !isIP(value))
    return null;
  if (isIP(value) === 4) return value;
  const canonical = new URL(`http://[${value}]`).hostname.slice(1, -1);
  const mapped = /^::ffff:([a-f0-9]{1,4}):([a-f0-9]{1,4})$/.exec(canonical);
  if (!mapped) return canonical;
  const [, highHex, lowHex] = mapped;
  if (!highHex || !lowHex) return null;
  const high = Number.parseInt(highHex, 16);
  const low = Number.parseInt(lowHex, 16);
  return [high >> 8, high & 255, low >> 8, low & 255].join('.');
}

const reportedProblems = new Set<string>();

// Once per process: the cause is configuration, so repeating it per request adds nothing.
function reportOnce(message: string): void {
  if (reportedProblems.has(message)) return;
  reportedProblems.add(message);
  logger.warn({ action: 'client_ip.resolve' }, message);
}

/** Null when no trusted source identifies the client: callers must fail closed. */
export function resolveTrustedClientIp(headers: Pick<Headers, 'get'>): string | null {
  if (isLocalValidation({ ...process.env, ...env })) return '127.0.0.1';
  if (env.VERCEL_ENV) return normalizeIp(headers.get('x-vercel-forwarded-for'));

  const header = env.TRUSTED_CLIENT_IP_HEADER;
  if (!header) {
    reportOnce(
      'Client IP unknown: set TRUSTED_CLIENT_IP_HEADER to the header your proxy overwrites with the client IP. Requests that need it are rejected.',
    );
    return null;
  }
  const ip = normalizeIp(headers.get(header));
  if (!ip) {
    reportOnce(
      'Client IP unknown: the TRUSTED_CLIENT_IP_HEADER header is missing or is not a single IP. Requests that need it are rejected.',
    );
  }
  return ip;
}
