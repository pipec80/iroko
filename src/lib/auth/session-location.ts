import { logger } from '@/lib/logger';

const CITY_MAX_LENGTH = 100;
const COUNTRY_CODE = /^[A-Z]{2}$/;

export type SessionGeo = { city: string | null; country: string | null };

type HeaderReader = Pick<Headers, 'get'>;
type RpcClient = {
  rpc: (
    fn: 'record_my_session_location',
    args: { p_city: string; p_country: string },
  ) => PromiseLike<{ error: { code?: string } | null }>;
};

function decodeCity(raw: string | null): string | null {
  if (!raw) return null;
  try {
    const city = decodeURIComponent(raw).trim();
    return city ? city.slice(0, CITY_MAX_LENGTH) : null;
  } catch {
    return null;
  }
}

/**
 * Reads the approximate location Vercel derives from the client IP.
 * Returns null outside Vercel (local dev) or when no usable value is present.
 */
export function readVercelGeo(headers: HeaderReader): SessionGeo | null {
  const city = decodeCity(headers.get('x-vercel-ip-city'));
  const rawCountry = headers.get('x-vercel-ip-country')?.trim().toUpperCase() ?? '';
  const country = COUNTRY_CODE.test(rawCountry) ? rawCountry : null;
  if (!city && !country) return null;
  return { city, country };
}

/**
 * Stores the current session's approximate location. Best effort: a failure is
 * logged and never breaks the page that triggered it.
 */
export async function recordSessionLocation(
  supabase: RpcClient,
  geo: SessionGeo | null,
): Promise<void> {
  if (!geo) return;
  try {
    const { error } = await supabase.rpc('record_my_session_location', {
      p_city: geo.city ?? '',
      p_country: geo.country ?? '',
    });
    if (error) {
      logger.warn(
        { action: 'session.recordLocation', code: error.code },
        'Session location not stored',
      );
    }
  } catch (err) {
    logger.warn(
      { action: 'session.recordLocation', err: err instanceof Error ? err.message : 'unknown' },
      'Session location not stored',
    );
  }
}
