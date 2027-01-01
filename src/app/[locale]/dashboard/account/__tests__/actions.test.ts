import { describe, it, expect, vi, beforeEach } from 'vitest';
import { getLocale } from 'next-intl/server';

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  getClaims: vi.fn(),
  getUser: vi.fn(),
  updateUser: vi.fn(),
  resetPasswordForEmail: vi.fn(),
  signOut: vi.fn(),
  storageUpload: vi.fn(),
  storageRemove: vi.fn().mockResolvedValue({ error: null }),
  revalidatePath: vi.fn(),
  redirect: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn().mockResolvedValue({
    auth: {
      getClaims: mocks.getClaims,
      getUser: mocks.getUser,
      updateUser: mocks.updateUser,
      resetPasswordForEmail: mocks.resetPasswordForEmail,
      signOut: mocks.signOut,
    },
    rpc: mocks.rpc,
    storage: {
      from: () => ({ upload: mocks.storageUpload, remove: mocks.storageRemove }),
    },
  }),
}));

vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), warn: mocks.warn, error: mocks.error },
}));

vi.mock('next/cache', () => ({ revalidatePath: mocks.revalidatePath }));

vi.mock('next-intl/server', () => ({
  getLocale: vi.fn().mockResolvedValue('es'),
}));

vi.mock('@/i18n/routing', () => ({ redirect: mocks.redirect }));

vi.mock('@/env', () => ({
  env: {
    SITE_URL: 'http://localhost:3000',
    LOG_LEVEL: 'silent',
    NODE_ENV: 'test',
    SUPABASE_SECRET_KEY: 'test-key',
    NEXT_PUBLIC_SUPABASE_URL: 'http://localhost:54321',
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'test-anon-key',
  },
}));

vi.mock('@sentry/nextjs', () => ({
  withScope: vi.fn(),
  captureException: vi.fn(),
}));

import {
  updateProfileAction,
  updateLocalePreferenceAction,
  updateEmailAction,
  updatePasswordFromSettingsAction,
  uploadAvatarAction,
  requestPasswordResetFromSettingsAction,
  deleteAccountAction,
  exportMyDataAction,
  generateRecoveryCodesAction,
  revokeSessionAction,
  renameSessionAction,
  revokeAllOtherSessionsAction,
  listMySessions,
} from '../actions';

// ─── Helpers ────────────────────────────────────────────────────────────────

function makeFormData(fields: Record<string, string>): FormData {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  return fd;
}

function mockAuthenticated(userId = 'user-uuid-123') {
  mocks.getClaims.mockResolvedValue({ data: { claims: { sub: userId } } });
}

function mockUnauthenticated() {
  mocks.getClaims.mockResolvedValue({ data: null });
}

const PREV = {};
const DATABASE_TEXT = 'duplicate key value violates unique constraint "accounts_private_idx"';

const validProfileData = {
  given_name: 'Ana',
  family_name: 'García',
  locale: 'es',
  timezone: 'Europe/Madrid',
  phone_number: '',
  birth_date: '',
  bio: '',
  website_url: '',
  company: '',
};

// ─── updateProfileAction ─────────────────────────────────────────────────────

describe('updateProfileAction', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.rpc.mockResolvedValue({ error: null });
  });

  it.each([
    ['an empty field', '', ''],
    ['an omitted field', null, undefined],
    ['a supplied phone', '+56912345678', '+56912345678'],
  ] as const)('preserves the RPC semantics for %s', async (_label, phone, expected) => {
    mockAuthenticated();
    const fd = makeFormData(validProfileData);
    if (phone === null) fd.delete('phone_number');
    else fd.set('phone_number', phone);

    await expect(updateProfileAction(PREV, fd)).resolves.toEqual({ success: 'profile_updated' });
    expect(mocks.rpc).toHaveBeenCalledWith(
      'update_my_profile',
      expect.objectContaining({ p_phone_number: expected }),
    );
  });

  it('should return fieldErrors when given_name is empty', async () => {
    mockAuthenticated();
    const fd = makeFormData({ ...validProfileData, given_name: '' });
    const result = await updateProfileAction(PREV, fd);
    expect(result.fieldErrors?.given_name).toBeDefined();
    expect(result.error).toBeUndefined();
  });

  it('should return fieldErrors when locale is unsupported', async () => {
    mockAuthenticated();
    const fd = makeFormData({ ...validProfileData, locale: 'de' });
    const result = await updateProfileAction(PREV, fd);
    expect(result.fieldErrors?.locale).toBeDefined();
  });

  it('should return not_authenticated when session is missing', async () => {
    mockUnauthenticated();
    const fd = makeFormData(validProfileData);
    const result = await updateProfileAction(PREV, fd);
    expect(result.error).toBe('not_authenticated');
  });

  it('should return the RPC error message (not the SQLSTATE code) when update fails', async () => {
    mockAuthenticated();
    mocks.rpc.mockResolvedValue({ error: { code: 'P0002', message: 'profile_not_found' } });
    const fd = makeFormData(validProfileData);
    const result = await updateProfileAction(PREV, fd);
    expect(result.error).toBe('profile_not_found');
    expect(result.success).toBeUndefined();
  });

  it('should return success and revalidate path on happy path', async () => {
    mockAuthenticated();
    const fd = makeFormData(validProfileData);
    const result = await updateProfileAction(PREV, fd);
    expect(result.success).toBe('profile_updated');
    expect(mocks.revalidatePath).toHaveBeenCalledWith('/[locale]/dashboard/account', 'page');
  });
});

// ─── updateEmailAction ───────────────────────────────────────────────────────

describe('updateEmailAction', () => {
  beforeEach(() => vi.clearAllMocks());

  it('should return fieldErrors for invalid email format', async () => {
    mockAuthenticated();
    const fd = makeFormData({ email: 'not-an-email' });
    const result = await updateEmailAction(PREV, fd);
    expect(result.fieldErrors?.email).toBeDefined();
  });

  it('should return not_authenticated when no session', async () => {
    mockUnauthenticated();
    const fd = makeFormData({ email: 'new@example.com' });
    const result = await updateEmailAction(PREV, fd);
    expect(result.error).toBe('not_authenticated');
  });

  it('should return auth error code when Supabase updateUser fails', async () => {
    mockAuthenticated();
    mocks.updateUser.mockResolvedValue({ error: { code: 'email_exists' } });
    const fd = makeFormData({ email: 'taken@example.com' });
    const result = await updateEmailAction(PREV, fd);
    expect(result.error).toBe('email_exists');
  });

  it('requests the email change with a confirmation URL in the current locale', async () => {
    mockAuthenticated();
    vi.mocked(getLocale).mockResolvedValueOnce('pt');
    mocks.updateUser.mockResolvedValue({ error: null });
    const fd = makeFormData({ email: 'new@example.com' });
    const result = await updateEmailAction(PREV, fd);
    expect(mocks.updateUser).toHaveBeenCalledWith(
      { email: 'new@example.com' },
      { emailRedirectTo: 'http://localhost:3000/pt/auth/confirm' },
    );
    expect(result.success).toBe('email_change_requested');
  });
});

// ─── deleteAccountAction ─────────────────────────────────────────────────────

describe('deleteAccountAction', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.redirect.mockImplementation(() => {
      throw Object.assign(new Error('redirect'), {
        digest: 'NEXT_REDIRECT:replace:/es/login?deleted=1',
      });
    });
    mocks.signOut.mockResolvedValue({ error: null });
  });

  it('should return fieldErrors when confirmation phrase is wrong', async () => {
    const fd = makeFormData({ confirmation: 'BORRAR' });
    const result = await deleteAccountAction(PREV, fd);
    expect(result.fieldErrors?.confirmation).toBeDefined();
  });

  it('should return not_authenticated when no session', async () => {
    mockUnauthenticated();
    const fd = makeFormData({ confirmation: 'ELIMINAR' });
    const result = await deleteAccountAction(PREV, fd);
    expect(result.error).toBe('not_authenticated');
  });

  it('should return a stable code when delete_my_account fails', async () => {
    mockAuthenticated();
    mocks.rpc.mockResolvedValue({ error: { code: '42501', message: DATABASE_TEXT } });
    const fd = makeFormData({ confirmation: 'ELIMINAR' });
    const result = await deleteAccountAction(PREV, fd);
    expect(result.error).toBe('delete_failed');
  });

  it('should surface the blocking account names when the caller is a sole team owner', async () => {
    mockAuthenticated();
    mocks.rpc.mockResolvedValue({
      error: {
        code: 'P0001',
        message: 'sole_owner_must_transfer',
        details: 'Acme Inc (acme-inc)',
      },
    });
    const fd = makeFormData({ confirmation: 'ELIMINAR' });
    const result = await deleteAccountAction(PREV, fd);
    expect(result.error).toBe('sole_owner_must_transfer');
    expect(result.blockingAccounts).toBe('Acme Inc (acme-inc)');
  });

  it('should call the delete_my_account RPC (not the old request_account_deletion)', async () => {
    mockAuthenticated();
    mocks.rpc.mockResolvedValue({ error: null });
    const fd = makeFormData({ confirmation: 'ELIMINAR' });
    await expect(deleteAccountAction(PREV, fd)).rejects.toThrow('redirect');
    expect(mocks.rpc).toHaveBeenCalledWith('delete_my_account');
  });

  it('should also accept "DELETE" as confirmation phrase (EN locale)', async () => {
    mockAuthenticated();
    mocks.rpc.mockResolvedValue({ error: null });
    const fd = makeFormData({ confirmation: 'DELETE' });
    await expect(deleteAccountAction(PREV, fd)).rejects.toThrow('redirect');
  });

  it('should sign out and redirect to /login?deleted=1 on success', async () => {
    mockAuthenticated();
    mocks.rpc.mockResolvedValue({ error: null });
    const fd = makeFormData({ confirmation: 'ELIMINAR' });
    await expect(deleteAccountAction(PREV, fd)).rejects.toThrow('redirect');
    expect(mocks.signOut).toHaveBeenCalledOnce();
    expect(mocks.redirect).toHaveBeenCalledWith(
      expect.objectContaining({ href: expect.stringContaining('/login?deleted=1') }),
    );
  });
});

// ─── exportMyDataAction ──────────────────────────────────────────────────────

describe('exportMyDataAction', () => {
  beforeEach(() => vi.clearAllMocks());

  it('should return not_authenticated when no session', async () => {
    mockUnauthenticated();
    const result = await exportMyDataAction();
    expect(result.error).toBe('not_authenticated');
    expect(result.data).toBeNull();
  });

  it('should return a stable code when export_my_data fails', async () => {
    mockAuthenticated();
    mocks.rpc.mockResolvedValue({ data: null, error: { code: '42501', message: DATABASE_TEXT } });
    const result = await exportMyDataAction();
    expect(result.error).toBe('export_failed');
    expect(result.data).toBeNull();
  });

  it('should return the exported jsonb snapshot on success', async () => {
    mockAuthenticated();
    const snapshot = { exported_at: '2026-07-24T00:00:00Z', profile: { id: 'user-uuid-123' } };
    mocks.rpc.mockResolvedValue({ data: snapshot, error: null });
    const result = await exportMyDataAction();
    expect(result.error).toBeUndefined();
    expect(result.data).toEqual(snapshot);
    expect(mocks.rpc).toHaveBeenCalledWith('export_my_data');
  });
});

// ─── generateRecoveryCodesAction ─────────────────────────────────────────────

describe('generateRecoveryCodesAction', () => {
  beforeEach(() => vi.clearAllMocks());

  it('should return not_authenticated when no session', async () => {
    mockUnauthenticated();
    const result = await generateRecoveryCodesAction(PREV, new FormData());
    expect(result.error).toBe('not_authenticated');
  });

  it.each([
    ['mfa_required', 'mfa_required'],
    ['mfa_recovery_in_progress', 'mfa_recovery_in_progress'],
    ['unexpected database details', 'recovery_generate_failed'],
  ])('maps generation error %s to a translated safe key', async (message, expected) => {
    mockAuthenticated();
    mocks.rpc.mockResolvedValue({ error: { code: '42501', message } });
    const result = await generateRecoveryCodesAction(PREV, new FormData());
    expect(result.error).toBe(expected);
  });

  it('should return codes array and revalidate on success', async () => {
    mockAuthenticated();
    mocks.rpc.mockResolvedValue({ data: ['code-1', 'code-2'], error: null });
    const result = await generateRecoveryCodesAction(PREV, new FormData());
    expect(result.success).toBe('recovery_codes_generated');
    expect(result.codes).toEqual(['code-1', 'code-2']);
    expect(mocks.revalidatePath).toHaveBeenCalledWith('/[locale]/dashboard/account', 'page');
  });
});

// ─── renameSessionAction ──────────────────────────────────────────────────────

describe('renameSessionAction', () => {
  const SESSION_ID = '550e8400-e29b-41d4-a716-446655440000';
  beforeEach(() => vi.clearAllMocks());

  it('rejects a non-string name before calling the database', async () => {
    const result = await renameSessionAction(SESSION_ID, null);
    expect(result).toEqual({ error: 'rename_failed' });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('should return invalid_session_id for non-UUID input', async () => {
    const result = await renameSessionAction('not-a-uuid', 'Laptop');
    expect(result.error).toBe('invalid_session_id');
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('should reject names over 60 characters before calling the database', async () => {
    mockAuthenticated();
    const result = await renameSessionAction(SESSION_ID, 'x'.repeat(61));
    expect(result.error).toBe('session_name_too_long');
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('should count characters, not UTF-16 units, like the database', async () => {
    mockAuthenticated();
    mocks.rpc.mockResolvedValue({ error: null });
    const result = await renameSessionAction(SESSION_ID, '💻'.repeat(60));
    expect(result.success).toBe('session_renamed');
  });

  it('should return not_authenticated when no session', async () => {
    mockUnauthenticated();
    const result = await renameSessionAction(SESSION_ID, 'Laptop');
    expect(result.error).toBe('not_authenticated');
  });

  it('should send the trimmed name and report success', async () => {
    mockAuthenticated();
    mocks.rpc.mockResolvedValue({ error: null });
    const result = await renameSessionAction(SESSION_ID, '  Laptop  ');
    expect(mocks.rpc).toHaveBeenCalledWith('rename_my_session', {
      p_session_id: SESSION_ID,
      p_name: 'Laptop',
    });
    expect(result.success).toBe('session_renamed');
  });

  it('should map database failures to a safe error', async () => {
    mockAuthenticated();
    mocks.rpc.mockResolvedValue({ error: { code: 'P0002', message: 'session_not_found' } });
    const result = await renameSessionAction(SESSION_ID, 'Laptop');
    expect(result.error).toBe('session_not_found');
  });
});

// ─── revokeSessionAction ──────────────────────────────────────────────────────

describe('revokeSessionAction', () => {
  beforeEach(() => vi.clearAllMocks());

  it('should return invalid_session_id for non-UUID input', async () => {
    const result = await revokeSessionAction('not-a-uuid');
    expect(result.error).toBe('invalid_session_id');
  });

  it('should return not_authenticated when no session', async () => {
    mockUnauthenticated();
    const result = await revokeSessionAction('550e8400-e29b-41d4-a716-446655440000');
    expect(result.error).toBe('not_authenticated');
  });

  it('should return the RPC error message (not the SQLSTATE code) when revoke fails', async () => {
    mockAuthenticated();
    mocks.rpc.mockResolvedValue({ error: { code: 'P0002', message: 'session_not_found' } });
    const result = await revokeSessionAction('550e8400-e29b-41d4-a716-446655440000');
    expect(result.error).toBe('session_not_found');
  });

  it('should return success and revalidate on happy path', async () => {
    mockAuthenticated();
    mocks.rpc.mockResolvedValue({ error: null });
    const result = await revokeSessionAction('550e8400-e29b-41d4-a716-446655440000');
    expect(result.success).toBe('session_revoked');
    expect(mocks.revalidatePath).toHaveBeenCalledWith('/[locale]/dashboard/account', 'page');
  });
});

// ─── revokeAllOtherSessionsAction ────────────────────────────────────────────

describe('revokeAllOtherSessionsAction', () => {
  beforeEach(() => vi.clearAllMocks());

  it('should return not_authenticated when no session', async () => {
    mockUnauthenticated();
    const result = await revokeAllOtherSessionsAction();
    expect(result.error).toBe('not_authenticated');
  });

  it('should return Supabase error code on sign out failure', async () => {
    mockAuthenticated();
    mocks.signOut.mockResolvedValue({ error: { code: 'network_error' } });
    const result = await revokeAllOtherSessionsAction();
    expect(result.error).toBe('network_error');
  });

  it('should return other_sessions_revoked and revalidate on success', async () => {
    mockAuthenticated();
    mocks.signOut.mockResolvedValue({ error: null });
    const result = await revokeAllOtherSessionsAction();
    expect(result.success).toBe('other_sessions_revoked');
    expect(mocks.revalidatePath).toHaveBeenCalledWith('/[locale]/dashboard/account', 'page');
  });
});

// ─── updatePasswordFromSettingsAction ────────────────────────────────────────

describe('updatePasswordFromSettingsAction', () => {
  const validPasswords = {
    current_password: 'OldPass1234',
    password: 'NewPass1234',
    confirm_password: 'NewPass1234',
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthenticated();
  });

  it('should return fieldErrors when confirm does not match', async () => {
    const fd = makeFormData({ ...validPasswords, confirm_password: 'Other1234X' });
    const result = await updatePasswordFromSettingsAction(PREV, fd);
    expect(result.fieldErrors?.confirm_password).toBeDefined();
    expect(mocks.updateUser).not.toHaveBeenCalled();
  });

  it('names the problem of each empty field with a translated code', async () => {
    const result = await updatePasswordFromSettingsAction(
      PREV,
      makeFormData({ current_password: '', password: 'StrongPass1!', confirm_password: '' }),
    );
    expect(result.fieldErrors).toEqual({
      current_password: ['current_password_required'],
      confirm_password: ['passwords_do_not_match'],
    });
  });

  it('should return fieldErrors when new password equals current', async () => {
    const fd = makeFormData({
      current_password: 'SamePass1234',
      password: 'SamePass1234',
      confirm_password: 'SamePass1234',
    });
    const result = await updatePasswordFromSettingsAction(PREV, fd);
    expect(result.fieldErrors).toBeDefined();
  });

  it('should return not_authenticated when no session', async () => {
    mockUnauthenticated();
    const fd = makeFormData(validPasswords);
    const result = await updatePasswordFromSettingsAction(PREV, fd);
    expect(result.error).toBe('not_authenticated');
  });

  it('should return Supabase error code when current password is wrong', async () => {
    mocks.updateUser.mockResolvedValue({ error: { code: 'invalid_credentials' } });
    const fd = makeFormData(validPasswords);
    const result = await updatePasswordFromSettingsAction(PREV, fd);
    expect(result.error).toBe('invalid_credentials');
  });

  it('sends current_password to Auth', async () => {
    mocks.updateUser.mockResolvedValue({ error: null });
    const fd = makeFormData(validPasswords);
    const result = await updatePasswordFromSettingsAction(PREV, fd);

    expect(result.success).toBe('password_updated');
    expect(mocks.updateUser).toHaveBeenCalledWith({
      password: 'NewPass1234',
      current_password: 'OldPass1234',
    });
  });
});

// ─── uploadAvatarAction ──────────────────────────────────────────────────────

describe('uploadAvatarAction', () => {
  function makeAvatarForm(file?: File): FormData {
    const fd = new FormData();
    if (file) fd.set('avatar', file);
    return fd;
  }

  function makeFile(size: number, type: string, name = 'avatar.png'): File {
    const bytes =
      type === 'image/png' ?
        Uint8Array.from(
          Buffer.from(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
            'base64',
          ),
        )
      : new Uint8Array(size);
    const file = new File([bytes], name, { type });
    Object.defineProperty(file, 'arrayBuffer', { value: async () => bytes.buffer });
    return file;
  }

  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthenticated();
    mocks.rpc.mockResolvedValue({ error: null });
    mocks.storageUpload.mockResolvedValue({ error: null });
  });

  it('should return no_file when avatar field is missing', async () => {
    const result = await uploadAvatarAction(PREV, makeAvatarForm());
    expect(result.error).toBe('no_file');
  });

  it('should return invalid_mime for unsupported file types', async () => {
    const result = await uploadAvatarAction(PREV, makeAvatarForm(makeFile(100, 'application/pdf')));
    expect(result.error).toBe('invalid_mime');
    expect(mocks.storageUpload).not.toHaveBeenCalled();
  });

  it('should return not_authenticated when no session', async () => {
    mockUnauthenticated();
    const result = await uploadAvatarAction(PREV, makeAvatarForm(makeFile(100, 'image/png')));
    expect(result.error).toBe('not_authenticated');
  });

  it('should return upload_failed when storage upload errors', async () => {
    mocks.storageUpload.mockResolvedValue({ error: { message: 'bucket full' } });
    const result = await uploadAvatarAction(PREV, makeAvatarForm(makeFile(100, 'image/png')));
    expect(result.error).toBe('upload_failed');
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('returns a stable public error when the avatar reference is rejected', async () => {
    mocks.rpc.mockResolvedValue({
      error: { code: 'P0001', message: 'provider diagnostic containing a private object path' },
    });
    const result = await uploadAvatarAction(PREV, makeAvatarForm(makeFile(100, 'image/png')));
    expect(result.error).toBe('update_avatar_failed');
  });

  it('should upload under the user folder, store db path and revalidate', async () => {
    const result = await uploadAvatarAction(
      PREV,
      makeAvatarForm(makeFile(100, 'image/png', 'me.PNG')),
    );

    expect(result.success).toBe('avatar_updated');
    // Path namespaced por usuario: evita sobrescribir avatares ajenos.
    expect(mocks.storageUpload).toHaveBeenCalledWith(
      expect.stringMatching(/^user-uuid-123\/avatar-[a-f0-9-]+\.webp$/),
      expect.objectContaining({ type: 'image/webp' }),
      expect.objectContaining({ upsert: false, contentType: 'image/webp' }),
    );
    expect(mocks.rpc).toHaveBeenCalledWith('update_my_profile', {
      p_avatar_url: expect.stringMatching(/^avatars\/user-uuid-123\/avatar-[a-f0-9-]+\.webp$/),
    });
    expect(mocks.revalidatePath).toHaveBeenCalledWith('/[locale]/dashboard/account', 'page');
  });
});

// ─── requestPasswordResetFromSettingsAction ──────────────────────────────────

describe('requestPasswordResetFromSettingsAction', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthenticated();
    mocks.getUser.mockResolvedValue({ data: { user: { email: 'ana@example.com' } } });
  });

  it('should return not_authenticated when no session', async () => {
    mockUnauthenticated();
    const result = await requestPasswordResetFromSettingsAction(PREV, new FormData());
    expect(result.error).toBe('not_authenticated');
  });

  it('should return no_email_on_account when the user has no email', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { email: undefined } } });
    const result = await requestPasswordResetFromSettingsAction(PREV, new FormData());
    expect(result.error).toBe('no_email_on_account');
  });

  it('should return Supabase error code when sending fails', async () => {
    mocks.resetPasswordForEmail.mockResolvedValue({ error: { code: 'over_request_rate_limit' } });
    const result = await requestPasswordResetFromSettingsAction(PREV, new FormData());
    expect(result.error).toBe('over_request_rate_limit');
  });

  it('should send the reset link to the session email — never to client input', async () => {
    mocks.resetPasswordForEmail.mockResolvedValue({ error: null });
    const result = await requestPasswordResetFromSettingsAction(PREV, new FormData());

    expect(result.success).toBe('reset_link_sent');
    expect(mocks.resetPasswordForEmail).toHaveBeenCalledWith(
      'ana@example.com',
      expect.objectContaining({
        redirectTo: expect.stringContaining('/auth/confirm?next=/es/reset-password'),
      }),
    );
  });
});

// ─── listMySessions ──────────────────────────────────────────────────────────

describe('listMySessions', () => {
  beforeEach(() => vi.clearAllMocks());

  it('should return empty array when not authenticated — never throws to the UI', async () => {
    mockUnauthenticated();
    const result = await listMySessions();
    expect(result).toEqual([]);
  });

  it('should distinguish an RPC failure from a valid empty session list', async () => {
    mockAuthenticated();
    mocks.rpc.mockResolvedValue({ data: null, error: { code: 'P0001' } });
    await expect(listMySessions()).rejects.toThrow('session_list_failed');
  });

  it('should return the session rows on success', async () => {
    mockAuthenticated();
    const rows = [
      {
        id: 'session-1',
        created_at: '2026-01-01',
        updated_at: null,
        not_after: null,
        user_agent: 'Mozilla/5.0',
        ip: '203.0.113.1',
        aal: 'aal1',
      },
    ];
    mocks.rpc.mockResolvedValue({ data: rows, error: null });
    const result = await listMySessions();
    expect(result).toEqual(rows);
  });
});

// ─── Database errors ─────────────────────────────────────────────────────────

describe('database errors', () => {
  const SESSION_ID = '11111111-1111-4111-8111-111111111111';
  const actions = [
    [
      'updateProfileAction',
      () => updateProfileAction(PREV, makeFormData(validProfileData)),
      'update_failed',
    ],
    ['updateLocalePreferenceAction', () => updateLocalePreferenceAction('en'), 'update_failed'],
    ['exportMyDataAction', () => exportMyDataAction(), 'export_failed'],
    [
      'deleteAccountAction',
      () => deleteAccountAction(PREV, makeFormData({ confirmation: 'ELIMINAR' })),
      'delete_failed',
    ],
    [
      'generateRecoveryCodesAction',
      () => generateRecoveryCodesAction(PREV, new FormData()),
      'recovery_generate_failed',
    ],
    ['revokeSessionAction', () => revokeSessionAction(SESSION_ID), 'revoke_failed'],
    ['renameSessionAction', () => renameSessionAction(SESSION_ID, 'Laptop'), 'rename_failed'],
  ] as const;

  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthenticated();
  });

  it.each(actions)('%s keeps database text in the log only', async (_name, run, fallback) => {
    mocks.rpc.mockResolvedValue({ data: null, error: { code: '23505', message: DATABASE_TEXT } });

    const result = await run();

    expect(result.error).toBe(fallback);
    expect(JSON.stringify(result)).not.toContain('accounts_private_idx');
    const logged = [...mocks.warn.mock.calls, ...mocks.error.mock.calls];
    expect(logged).toHaveLength(1);
    expect(logged[0]?.[0]).toMatchObject({ code: '23505', message: DATABASE_TEXT });
  });

  it.each(actions.slice(0, 6))('%s still reports a pending second factor', async (_name, run) => {
    mocks.rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'mfa_required' } });
    expect((await run()).error).toBe('mfa_required');
  });
});
