export type MfaOption = { id: string; kind: 'totp' | 'phone' };

type AuthFactor = { id: string; status: string; factor_type?: string };

/** Keeps the authenticator first and offers verified SMS factors only when enabled. */
export function selectMfaOptions(factors: readonly AuthFactor[], allowPhone: boolean): MfaOption[] {
  const options: MfaOption[] = [];
  for (const factor of factors) {
    if (factor.status !== 'verified') continue;
    if (factor.factor_type === 'phone') {
      if (allowPhone) options.push({ id: factor.id, kind: 'phone' });
    } else if (!factor.factor_type || factor.factor_type === 'totp') {
      options.push({ id: factor.id, kind: 'totp' });
    }
  }
  return options.sort(
    (first, second) => Number(first.kind === 'phone') - Number(second.kind === 'phone'),
  );
}

/** Normalizes punctuation while requiring an explicit international country code. */
export function normalizeAuthPhone(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const phone = input.trim().replace(/[ ()-]/g, '');
  return /^\+[1-9]\d{7,14}$/.test(phone) ? phone : null;
}
