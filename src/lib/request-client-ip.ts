import { isIP } from 'node:net';

import { env } from '@/env';
import { isLocalValidation } from '@/lib/local-validation';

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

/** Uses the hosting provider's IP or the explicit isolated local profile. */
export function resolveTrustedClientIp(headers: Pick<Headers, 'get'>): string | null {
  if (isLocalValidation({ ...process.env, ...env })) return '127.0.0.1';
  if (!env.VERCEL_ENV) return null;
  return normalizeIp(headers.get('x-vercel-forwarded-for'));
}
