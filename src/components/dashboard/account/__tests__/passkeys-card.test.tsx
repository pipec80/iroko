import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const auth = vi.hoisted(() => ({
  registerPasskey: vi.fn(),
  passkey: { list: vi.fn(), delete: vi.fn() },
}));

vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('@/lib/supabase/passkey-client', () => ({ getPasskeyClient: () => ({ auth }) }));

import { PasskeysCard } from '../passkeys-card';

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

describe('passkey management', () => {
  it('allows a signed-in user to remove a lost passkey even without browser WebAuthn', async () => {
    vi.stubGlobal('isSecureContext', true);
    vi.stubGlobal('PublicKeyCredential', undefined);
    auth.passkey.list
      .mockResolvedValueOnce({ data: [{ id: 'saved-key', friendly_name: 'Old laptop' }] })
      .mockResolvedValueOnce({ data: [] });
    auth.passkey.delete.mockResolvedValue({ error: null });
    render(<PasskeysCard />);

    fireEvent.click(await screen.findByRole('button', { name: 'removeNamed' }));

    expect((await screen.findByRole('status')).textContent).toBe('removed');
    expect(auth.passkey.delete).toHaveBeenCalledExactlyOnceWith({ passkeyId: 'saved-key' });
    expect(screen.queryByText('Old laptop')).toBeNull();
    expect(auth.registerPasskey).not.toHaveBeenCalled();
  });

  it('keeps registration unavailable without browser WebAuthn', async () => {
    vi.stubGlobal('isSecureContext', true);
    vi.stubGlobal('PublicKeyCredential', undefined);
    auth.passkey.list.mockResolvedValue({ data: [] });
    render(<PasskeysCard />);

    fireEvent.click(screen.getByRole('button', { name: 'add' }));

    expect((await screen.findByRole('alert')).textContent).toBe('failed');
    expect(auth.registerPasskey).not.toHaveBeenCalled();
  });
});
