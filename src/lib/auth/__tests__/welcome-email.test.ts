import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { Database } from '@/types/database';

import type { SupabaseClient, User } from '@supabase/supabase-js';

const mocks = vi.hoisted(() => ({
  after: vi.fn(),
  emailEnabled: vi.fn(),
  send: vi.fn(),
  error: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock('next/server', () => ({ after: mocks.after }));
vi.mock('@/lib/email', () => ({
  emailEnabled: mocks.emailEnabled,
  sendWelcomeEmail: mocks.send,
}));
vi.mock('@/lib/logger', () => ({ logger: { error: mocks.error } }));

import { scheduleWelcomeEmail } from '../welcome-email';

const supabase = { rpc: mocks.rpc } as unknown as SupabaseClient<Database>;
const user = {
  id: 'user-1',
  email: 'new@example.com',
  user_metadata: { given_name: 'Ana', app_locale: 'fr' },
} as unknown as User;

async function runScheduled() {
  const task = mocks.after.mock.calls[0]?.[0] as (() => Promise<void>) | undefined;
  await task?.();
}

describe('scheduleWelcomeEmail', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.emailEnabled.mockReturnValue(true);
    mocks.send.mockResolvedValue(undefined);
  });

  it('should send the welcome email when the database claim succeeds', async () => {
    mocks.rpc.mockResolvedValue({ data: true, error: null });

    await scheduleWelcomeEmail(supabase, user, 'fr');
    await runScheduled();

    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith('claim_welcome_email');
    expect(mocks.send).toHaveBeenCalledExactlyOnceWith('new@example.com', 'Ana', 'fr');
  });

  it('should save the language of the page when Google created the account', async () => {
    mocks.rpc.mockResolvedValue({ data: true, error: null });

    await scheduleWelcomeEmail(supabase, { ...user, user_metadata: { app_locale: 'es' } }, 'pt');
    await runScheduled();

    expect(mocks.rpc).toHaveBeenLastCalledWith('update_my_profile', { p_locale: 'pt' });
    expect(mocks.send).toHaveBeenCalledExactlyOnceWith('new@example.com', '', 'pt');
  });

  it('should still welcome when the language cannot be saved', async () => {
    mocks.rpc
      .mockResolvedValueOnce({ data: true, error: null })
      .mockResolvedValueOnce({ data: null, error: { code: '57014' } });

    await scheduleWelcomeEmail(supabase, { ...user, user_metadata: {} }, 'pt');
    await runScheduled();

    expect(mocks.send).toHaveBeenCalledOnce();
    expect(mocks.error).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'user-1', code: '57014' }),
      'Account language not saved',
    );
  });

  it('should consume the claim without sending when the app cannot send email', async () => {
    mocks.emailEnabled.mockReturnValue(false);
    mocks.rpc.mockResolvedValue({ data: true, error: null });

    await scheduleWelcomeEmail(supabase, user, 'fr');

    // Turning email on later must not greet an old account.
    expect(mocks.rpc).toHaveBeenCalledOnce();
    expect(mocks.after).not.toHaveBeenCalled();
  });

  it('should stay silent on a recurring login when the account was already greeted', async () => {
    mocks.rpc.mockResolvedValue({ data: false, error: null });

    await scheduleWelcomeEmail(supabase, user, 'fr');

    expect(mocks.after).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it('should log and not send when the claim fails, without throwing', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { code: 'PGRST301' } });

    await expect(scheduleWelcomeEmail(supabase, user, 'fr')).resolves.toBeUndefined();

    expect(mocks.send).not.toHaveBeenCalled();
    expect(mocks.error).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'user-1', code: 'PGRST301' }),
      'Welcome claim failed',
    );
  });

  it('should wait quietly when the login still needs its second factor', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'mfa_required' } });

    await scheduleWelcomeEmail(supabase, user, 'fr');

    expect(mocks.after).not.toHaveBeenCalled();
    expect(mocks.error).not.toHaveBeenCalled();
  });

  it('should not claim when the user has no email address', async () => {
    await scheduleWelcomeEmail(supabase, { ...user, email: undefined }, 'fr');

    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('should log a delivery failure after the claim', async () => {
    mocks.rpc.mockResolvedValue({ data: true, error: null });
    mocks.send.mockRejectedValue(new Error('provider down'));

    await scheduleWelcomeEmail(supabase, user, 'fr');
    await runScheduled();

    expect(mocks.error).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'user-1' }),
      'Welcome email delivery failed',
    );
  });
});
