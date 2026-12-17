import { describe, expect, it, vi } from 'vitest';

const warn = vi.hoisted(() => vi.fn());
vi.mock('@/lib/logger', () => ({ logger: { warn } }));

import { readVercelGeo, recordSessionLocation } from './session-location';

function headersOf(values: Record<string, string>) {
  return new Headers(values);
}

describe('readVercelGeo', () => {
  it('should decode the city and upper-case the country from Vercel headers', () => {
    const geo = readVercelGeo(
      headersOf({ 'x-vercel-ip-city': 'Vi%C3%B1a%20del%20Mar', 'x-vercel-ip-country': 'cl' }),
    );
    expect(geo).toEqual({ city: 'Viña del Mar', country: 'CL' });
  });

  it('should return null when the request carries no geolocation', () => {
    expect(readVercelGeo(headersOf({}))).toBeNull();
  });

  it('should keep the country and drop a city that cannot be decoded', () => {
    const geo = readVercelGeo(
      headersOf({ 'x-vercel-ip-city': '%E0%A4%A', 'x-vercel-ip-country': 'PE' }),
    );
    expect(geo).toEqual({ city: null, country: 'PE' });
  });

  it('should ignore a malformed country code', () => {
    const geo = readVercelGeo(headersOf({ 'x-vercel-ip-country': 'XX1' }));
    expect(geo).toBeNull();
  });
});

describe('recordSessionLocation', () => {
  it('should store the location of the current session', async () => {
    const rpc = vi.fn().mockResolvedValue({ error: null });
    await recordSessionLocation({ rpc }, { city: 'Santiago', country: 'CL' });
    expect(rpc).toHaveBeenCalledWith('record_my_session_location', {
      p_city: 'Santiago',
      p_country: 'CL',
    });
  });

  it('should skip the database when there is no geolocation', async () => {
    const rpc = vi.fn();
    await recordSessionLocation({ rpc }, null);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('should never fail the page when the database rejects the write', async () => {
    const rpc = vi.fn().mockResolvedValue({ error: { code: '42501', message: 'denied' } });
    await expect(
      recordSessionLocation({ rpc }, { city: null, country: 'CL' }),
    ).resolves.toBeUndefined();

    const throwing = vi.fn().mockRejectedValue(new Error('network'));
    await expect(
      recordSessionLocation({ rpc: throwing }, { city: null, country: 'CL' }),
    ).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(2);
  });
});
