import { describe, expect, it, vi } from 'vitest';

import { signInWithPasskeyAndCheckMfa } from './passkey-login';

function fixture() {
  return {
    signInWithPasskey: vi.fn().mockResolvedValue({ data: { session: {} }, error: null }),
    mfa: { listFactors: vi.fn().mockResolvedValue({ data: { all: [] }, error: null }) },
    signOut: vi.fn().mockResolvedValue({ error: null }),
  };
}

describe('passkey login and the existing MFA gate', () => {
  it('continues with the existing session when no MFA factor is enrolled', async () => {
    await expect(signInWithPasskeyAndCheckMfa(fixture())).resolves.toEqual({ status: 'signedIn' });
  });

  it('continues to MFA when GoTrue returns a verified factor', async () => {
    const auth = fixture();
    auth.mfa.listFactors.mockResolvedValue({
      data: { all: [{ id: 'existing-factor', status: 'verified' }] },
      error: null,
    });
    await expect(signInWithPasskeyAndCheckMfa(auth)).resolves.toEqual({
      status: 'mfa',
      factorId: 'existing-factor',
    });
  });

  it('does not keep the new session when factor status cannot be checked', async () => {
    const auth = fixture();
    auth.mfa.listFactors.mockResolvedValue({ data: null, error: new Error('unavailable') });
    await expect(signInWithPasskeyAndCheckMfa(auth)).resolves.toEqual({ status: 'failed' });
    expect(auth.signOut).toHaveBeenCalledExactlyOnceWith({ scope: 'local' });
  });

  it('keeps password fallback available when the browser ceremony fails', async () => {
    const auth = fixture();
    auth.signInWithPasskey.mockResolvedValue({ data: null, error: new Error('cancelled') });
    await expect(signInWithPasskeyAndCheckMfa(auth)).resolves.toEqual({ status: 'failed' });
    expect(auth.mfa.listFactors).not.toHaveBeenCalled();
  });
});
