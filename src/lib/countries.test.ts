import { describe, expect, it } from 'vitest';

import { countryOptions, filterCountries, isCountryCode, resolveCountryCode } from './countries';

describe('countries', () => {
  it('should name every country in the requested locale', () => {
    const spanish = countryOptions('es');
    expect(spanish.find((option) => option.code === 'PE')?.name).toBe('Perú');
    expect(countryOptions('en').find((option) => option.code === 'PE')?.name).toBe('Peru');
  });

  it('should match names ignoring accents and case', () => {
    const matches = filterCountries(countryOptions('es'), 'PERU').map((option) => option.code);
    expect(matches).toContain('PE');
  });

  it('should match an exact ISO code', () => {
    const matches = filterCountries(countryOptions('es'), 'cl').map((option) => option.code);
    expect(matches).toContain('CL');
  });

  it('should tell ISO codes apart from legacy free text', () => {
    expect(isCountryCode('CL')).toBe(true);
    expect(isCountryCode('Chile')).toBe(false);
    expect(isCountryCode('')).toBe(false);
  });

  it('should map a legacy country name to its code', () => {
    expect(resolveCountryCode('Perú', 'es')).toBe('PE');
    expect(resolveCountryCode('peru', 'es')).toBe('PE');
    expect(resolveCountryCode('CL', 'es')).toBe('CL');
    expect(resolveCountryCode('Atlántida', 'es')).toBeNull();
  });

  it('should only treat known codes as ISO codes', () => {
    expect(isCountryCode('ZZ')).toBe(false);
  });
});
