import { AuthRetryableFetchError, AuthSessionMissingError } from '@supabase/supabase-js';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  adminRpc: vi.fn().mockResolvedValue({ data: null, error: null }),
  features: { saml: false, billing: true },
  getClaims: vi.fn(),
  refreshSession: vi.fn(),
  redirect: vi.fn(),
  revalidatePath: vi.fn(),
  captureServer: vi.fn(),
  notify: vi.fn(async () => {}),
}));

const { emailEnabled, mockSendInvitationEmail, mockGetUser, mockAdminFrom } = vi.hoisted(() => ({
  emailEnabled: vi.fn(() => true),
  mockSendInvitationEmail: vi.fn(() => Promise.resolve() as Promise<void>),
  mockGetUser: vi.fn(),
  mockAdminFrom: vi.fn(),
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn().mockResolvedValue({
    auth: {
      getClaims: mocks.getClaims,
      getUser: mockGetUser,
      refreshSession: mocks.refreshSession,
    },
    rpc: mocks.rpc,
  }),
}));

vi.mock('next/cache', () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock('next/navigation', () => ({ redirect: mocks.redirect }));
vi.mock('@/config/app.config', () => ({ appConfig: { features: mocks.features } }));

vi.mock('next-intl/server', () => ({ getLocale: vi.fn().mockResolvedValue('en') }));

vi.mock('next/server', () => ({
  after: vi.fn().mockImplementation((fn: () => unknown) => void fn()),
}));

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

vi.mock('@/lib/email', () => ({
  emailEnabled,
  sendInvitationEmail: mockSendInvitationEmail,
}));

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: vi.fn().mockReturnValue({
    from: mockAdminFrom,
    rpc: mocks.adminRpc,
  }),
}));

vi.mock('@/lib/analytics/server', () => ({
  captureServer: mocks.captureServer,
}));

vi.mock('@/lib/notifications', () => ({
  notify: mocks.notify,
}));

import {
  changeMemberRole,
  getTeamMembers,
  inviteMembers,
  leaveTeam,
  removeMember,
  revokeInvitation,
  transferOwnership,
} from '../actions';

// ─── Helpers ────────────────────────────────────────────────────────────────

function makeFormData(fields: Record<string, string>): FormData {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  return fd;
}

const ACCOUNT_ID = 'acct-uuid-111';

function mockAuthenticatedWithAccount(accountId = ACCOUNT_ID) {
  mocks.getClaims.mockResolvedValue({
    data: { claims: { app_metadata: { account_id: accountId } } },
  });
}

function mockNoAccount() {
  mocks.getClaims.mockResolvedValue({
    data: { claims: { app_metadata: {} } },
  });
}

it('creates no invitation when the app cannot send its only link', async () => {
  mockAuthenticatedWithAccount();
  emailEnabled.mockReturnValueOnce(false);
  const result = await inviteMembers(makeFormData({ emails: 'a@example.com', role: 'member' }));
  expect(result).toEqual({ error: 'email_unavailable' });
  expect(mocks.rpc).not.toHaveBeenCalled();
});

describe('team lifecycle action boundaries', () => {
  const resourceId = '550e8400-e29b-41d4-a716-446655440000';

  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthenticatedWithAccount();
  });

  it.each<{
    action: typeof changeMemberRole;
    valid: Record<string, string>;
    invalid: Record<string, string>;
    rpc: string;
    args: Record<string, string>;
    error: string;
  }>([
    {
      action: changeMemberRole,
      valid: { userId: resourceId, role: 'viewer' },
      invalid: { userId: resourceId, role: 'owner' },
      rpc: 'change_member_role',
      args: { p_account_id: ACCOUNT_ID, p_user_id: resourceId, p_role: 'viewer' },
      error: 'not_authorized',
    },
    {
      action: transferOwnership,
      valid: { newOwnerUserId: resourceId },
      invalid: { newOwnerUserId: 'invalid' },
      rpc: 'transfer_ownership',
      args: { p_account_id: ACCOUNT_ID, p_new_owner: resourceId },
      error: 'target_not_a_member',
    },
    {
      action: revokeInvitation,
      valid: { invitationId: resourceId },
      invalid: { invitationId: 'invalid' },
      rpc: 'revoke_invitation',
      args: { p_invitation_id: resourceId },
      error: 'invitation_not_pending',
    },
  ])('$rpc validates input, maps denial and revalidates only on success', async (contract) => {
    await expect(contract.action(makeFormData(contract.invalid))).resolves.toEqual({
      error: 'invalid_input',
    });
    expect(mocks.rpc).not.toHaveBeenCalled();

    mocks.rpc.mockResolvedValueOnce({ error: { message: contract.error } });
    await expect(contract.action(makeFormData(contract.valid))).resolves.toEqual({
      error: contract.error,
    });
    expect(mocks.rpc).toHaveBeenLastCalledWith(contract.rpc, contract.args);
    expect(mocks.revalidatePath).not.toHaveBeenCalled();

    mocks.rpc.mockResolvedValueOnce({ error: null });
    await expect(contract.action(makeFormData(contract.valid))).resolves.toEqual({ success: true });
    expect(mocks.rpc).toHaveBeenLastCalledWith(contract.rpc, contract.args);
    expect(mocks.revalidatePath).toHaveBeenCalledExactlyOnceWith(
      '/[locale]/dashboard/members',
      'page',
    );
  });

  it('does not call account-scoped RPCs without an active account', async () => {
    mockNoAccount();
    await expect(
      changeMemberRole(makeFormData({ userId: resourceId, role: 'viewer' })),
    ).resolves.toEqual({ error: 'no_account' });
    await expect(transferOwnership(makeFormData({ newOwnerUserId: resourceId }))).resolves.toEqual({
      error: 'no_account',
    });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});

describe('leaveTeam', () => {
  it('offers session recovery after leaving the team when refresh fails', async () => {
    vi.clearAllMocks();
    mockAuthenticatedWithAccount();
    mocks.rpc.mockResolvedValue({ error: null });
    mocks.refreshSession.mockResolvedValue({ error: { code: 'network' } });

    await leaveTeam();

    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith('leave_team', { p_account_id: ACCOUNT_ID });
    expect(mocks.redirect).toHaveBeenCalledWith('/en/auth/refresh-account');
  });
});

// ─── getTeamMembers ───────────────────────────────────────────────────────────

describe('getTeamMembers', () => {
  beforeEach(() => vi.clearAllMocks());

  it('should return empty array and error when no account_id in claims', async () => {
    mockNoAccount();
    const result = await getTeamMembers();
    expect(result.data).toEqual([]);
    expect(result.error).toBe('no_account');
  });

  it.each([
    ['fetch_failed', new AuthRetryableFetchError('service unavailable', 503)],
    ['no_account', new AuthSessionMissingError()],
  ] as const)('returns %s when Supabase returns an Auth error', async (expected, error) => {
    mocks.getClaims.mockResolvedValue({ data: null, error });
    await expect(getTeamMembers()).resolves.toEqual({ data: [], error: expected });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('should return an empty array and a generic error when the RPC fails', async () => {
    mockAuthenticatedWithAccount();
    mocks.rpc.mockResolvedValue({
      data: null,
      error: { code: 'P0001', message: 'database error' },
    });
    const result = await getTeamMembers();
    expect(result.data).toEqual([]);
    expect(result.error).toBe('fetch_failed');
  });

  it('should distinguish an explicit membership denial from other RPC errors', async () => {
    mockAuthenticatedWithAccount();
    mocks.rpc.mockResolvedValue({
      data: null,
      error: { code: 'P0001', message: 'Not a member of this account' },
    });
    await expect(getTeamMembers()).resolves.toEqual({ data: [], error: 'not_authorized' });
  });

  it('should return team members array on success', async () => {
    mockAuthenticatedWithAccount();
    const members = [
      {
        user_id: 'u1',
        email: 'alice@example.com',
        display_name: 'Alice',
        given_name: 'Alice',
        family_name: 'Smith',
        avatar_url: null,
        role: 'admin',
        status: 'active',
        joined_at: '2025-01-01',
      },
    ];
    mocks.rpc.mockResolvedValue({ data: members, error: null });
    const result = await getTeamMembers();
    expect(result.data).toEqual(members);
    expect(result.error).toBeUndefined();
  });
});

// ─── inviteMembers ────────────────────────────────────────────────────────────

describe('inviteMembers', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1', email: 'owner@example.com' } } });
  });

  it('should return validation error when emails field is empty', async () => {
    const fd = makeFormData({ emails: '', role: 'member' });
    const result = await inviteMembers(fd);
    expect(result.error).toBeDefined();
  });

  it('should return validation error when email format is invalid', async () => {
    const fd = makeFormData({ emails: 'not-an-email', role: 'member' });
    const result = await inviteMembers(fd);
    expect(result.error).toMatch(/email/i);
  });

  it('should return validation error when more than 10 emails are provided', async () => {
    const emails = Array.from({ length: 11 }, (_, i) => `user${i}@example.com`).join(',');
    const fd = makeFormData({ emails, role: 'member' });
    const result = await inviteMembers(fd);
    expect(result.error).toBeDefined();
  });

  it('should return validation error for invalid role', async () => {
    const fd = makeFormData({ emails: 'user@example.com', role: 'owner' });
    const result = await inviteMembers(fd);
    expect(result.error).toBeDefined();
  });

  it('should return no_account when account_id is missing from claims', async () => {
    mockNoAccount();
    const fd = makeFormData({ emails: 'user@example.com', role: 'member' });
    const result = await inviteMembers(fd);
    expect(result.error).toBe('no_account');
  });

  it('should map unknown RPC errors to a safe generic code without leaking the raw message', async () => {
    mockAuthenticatedWithAccount();
    mocks.rpc.mockResolvedValue({
      data: null,
      error: { message: 'Only owner or admin can invite members', code: 'P0001' },
    });
    const fd = makeFormData({ emails: 'user@example.com', role: 'member' });
    const result = await inviteMembers(fd);
    expect(result.error).toBe('invite_failed');
    expect(mocks.captureServer).not.toHaveBeenCalled();
    expect(mocks.notify).not.toHaveBeenCalled();
  });

  it('should surface seat_limit_reached as a typed error and capture feature_limit_reached', async () => {
    mockAuthenticatedWithAccount();
    mocks.rpc.mockResolvedValue({ data: null, error: { message: 'seat_limit_reached' } });
    const fd = makeFormData({ emails: 'user@example.com', role: 'member' });
    const result = await inviteMembers(fd);
    expect(result.error).toBe('seat_limit_reached');
    expect(mocks.captureServer).toHaveBeenCalledWith({
      event: 'feature_limit_reached',
      properties: { limit_key: 'seats_max' },
      distinctId: 'user-1',
      accountId: ACCOUNT_ID,
    });
    expect(mocks.notify).toHaveBeenCalledWith('user-1', {
      type: 'warning',
      title: 'Alcanzaste el límite de miembros de tu plan',
      link: '/en/dashboard/billing',
    });
  });

  it('should still surface seat_limit_reached when notify() fails', async () => {
    mockAuthenticatedWithAccount();
    mocks.rpc.mockResolvedValue({ data: null, error: { message: 'seat_limit_reached' } });
    mocks.notify.mockRejectedValueOnce(new Error('insert failed'));
    const fd = makeFormData({ emails: 'user@example.com', role: 'member' });
    const result = await inviteMembers(fd);
    expect(result.error).toBe('seat_limit_reached');
  });

  it('should return success with count and revalidate on happy path', async () => {
    mockAuthenticatedWithAccount();
    mocks.rpc.mockResolvedValue({
      data: [
        { email: 'alice@example.com', token: 'tok-a' },
        { email: 'bob@example.com', token: 'tok-b' },
      ],
      error: null,
    });
    const fd = makeFormData({ emails: 'alice@example.com,bob@example.com', role: 'member' });
    const result = await inviteMembers(fd);
    expect(result.success).toBe(true);
    expect(result.count).toBe(2);
    // La lista de miembros vive en /dashboard/members; /dashboard/team fue
    // eliminada como ruta duplicada, así que revalidarla no refrescaba nada.
    expect(mocks.revalidatePath).toHaveBeenCalledWith('/[locale]/dashboard/members', 'page');
    expect(mocks.captureServer).toHaveBeenCalledWith({
      event: 'invitation_sent',
      properties: { role: 'member', invited_count: 2 },
      distinctId: 'user-1',
      accountId: ACCOUNT_ID,
    });
  });

  it('should send invitation emails after successful RPC', async () => {
    // Arrange — invite_members retorna tokens directamente (ya no consulta la DB)
    const fakeInvitations = [
      { email: 'alice@example.com', token: 'tok-a' },
      { email: 'bob@example.com', token: 'tok-b' },
    ];
    mockAuthenticatedWithAccount();
    mocks.rpc.mockResolvedValue({ data: fakeInvitations, error: null });
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1', email: 'owner@example.com' } } });
    const fd = makeFormData({ emails: 'alice@example.com,bob@example.com', role: 'member' });
    const accounts: Record<string, string> = { 'alice@example.com': 'fr' };
    mocks.adminRpc.mockImplementation(async (name: string, args: { p_email: string }) => ({
      data:
        name === 'email_recipient_locale' ?
          (accounts[args.p_email] ?? null)
        : args.p_email in accounts,
      error: null,
    }));

    // Act
    await inviteMembers(fd);

    // Assert
    expect(mockSendInvitationEmail).toHaveBeenCalledTimes(2);
    expect(mockSendInvitationEmail).toHaveBeenCalledWith(
      'alice@example.com',
      expect.objectContaining({
        inviterEmail: 'owner@example.com',
        teamRole: 'member',
        // An existing account keeps its own language.
        locale: 'fr',
        inviteUrl:
          'http://localhost:3000/fr/login?next=%2Ffr%2Fauth%2Faccept-invitation%3Ftoken%3Dtok-a',
      }),
    );
    expect(mockSendInvitationEmail).toHaveBeenCalledWith(
      'bob@example.com',
      expect.objectContaining({
        inviterEmail: 'owner@example.com',
        teamRole: 'member',
        // A new person gets the inviter's locale (mocked 'en'), not the hardcoded default.
        locale: 'en',
        inviteUrl:
          'http://localhost:3000/en/signup?next=%2Fen%2Fauth%2Faccept-invitation%3Ftoken%3Dtok-b',
      }),
    );
  });

  it('should still send the invitation when the language lookup fails', async () => {
    mockAuthenticatedWithAccount();
    mocks.rpc.mockResolvedValue({
      data: [{ email: 'alice@example.com', token: 'tok-a' }],
      error: null,
    });
    mocks.adminRpc.mockRejectedValue(new Error('network down'));

    await inviteMembers(makeFormData({ emails: 'alice@example.com', role: 'member' }));

    expect(mockSendInvitationEmail).toHaveBeenCalledWith(
      'alice@example.com',
      expect.objectContaining({
        locale: 'en',
        inviteUrl: 'http://localhost:3000/en/auth/accept-invitation?token=tok-a',
      }),
    );
  });

  it('sends a link to the invitation entry when SAML is enabled', async () => {
    mockAuthenticatedWithAccount();
    mocks.adminRpc.mockResolvedValue({ data: null, error: null });
    const token = 'a'.repeat(64);
    mocks.rpc.mockResolvedValue({ data: [{ email: 'alice@example.com', token }], error: null });
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1', email: 'owner@example.com' } } });
    mocks.features.saml = true;
    try {
      await inviteMembers(makeFormData({ emails: 'alice@example.com', role: 'member' }));
      expect(mocks.adminRpc).not.toHaveBeenCalledWith(
        'invitation_recipient_exists',
        expect.anything(),
      );
      expect(mockSendInvitationEmail).toHaveBeenCalledWith(
        'alice@example.com',
        expect.objectContaining({
          inviteUrl: `http://localhost:3000/en/auth/accept-invitation?token=${token}`,
        }),
      );
    } finally {
      mocks.features.saml = false;
    }
  });

  it('should not send emails when RPC returns 0 invitations created', async () => {
    // Arrange
    mockAuthenticatedWithAccount();
    mocks.rpc.mockResolvedValue({ data: [], error: null });
    const fd = makeFormData({ emails: 'alice@example.com', role: 'member' });

    // Act
    await inviteMembers(fd);

    // Assert
    expect(mockSendInvitationEmail).not.toHaveBeenCalled();
  });
});

// ─── removeMember ─────────────────────────────────────────────────────────────

describe('removeMember', () => {
  beforeEach(() => vi.clearAllMocks());

  it('should return invalid_user_id when userId is not a UUID', async () => {
    const fd = makeFormData({ userId: 'not-a-uuid' });
    const result = await removeMember(fd);
    expect(result.error).toBe('invalid_user_id');
  });

  it('should return no_account when account_id is missing from claims', async () => {
    mockNoAccount();
    const fd = makeFormData({ userId: '550e8400-e29b-41d4-a716-446655440000' });
    const result = await removeMember(fd);
    expect(result.error).toBe('no_account');
  });

  it('should map RPC errors to a safe generic code without leaking the raw message', async () => {
    mockAuthenticatedWithAccount();
    mocks.rpc.mockResolvedValue({ error: { message: 'Cannot remove the account owner' } });
    const fd = makeFormData({ userId: '550e8400-e29b-41d4-a716-446655440000' });
    const result = await removeMember(fd);
    expect(result.error).toBe('remove_failed');
  });

  it('should return success and revalidate on happy path', async () => {
    mockAuthenticatedWithAccount();
    mocks.rpc.mockResolvedValue({ error: null });
    const fd = makeFormData({ userId: '550e8400-e29b-41d4-a716-446655440000' });
    const result = await removeMember(fd);
    expect(result.success).toBe(true);
    expect(mocks.revalidatePath).toHaveBeenCalledWith('/[locale]/dashboard/members', 'page');
  });

  describe('inviteMembers — resultados que antes se veían como éxito', () => {
    it('should report already_invited when every email had a pending invitation', async () => {
      // Arrange — invite_members se traga el unique_violation y devuelve 0 filas.
      mockAuthenticatedWithAccount();
      mocks.rpc.mockResolvedValue({ data: [], error: null });
      const fd = makeFormData({ emails: 'alice@example.com', role: 'member' });

      // Act
      const result = await inviteMembers(fd);

      // Assert — antes esto devolvía { success: true, count: 0 } y la UI
      // cerraba el diálogo como si hubiera enviado algo.
      expect(result.error).toBe('already_invited');
      expect(result.success).toBeUndefined();
      expect(mockSendInvitationEmail).not.toHaveBeenCalled();
    });

    it('distinguishes existing team members from pending invitations', async () => {
      mockAuthenticatedWithAccount();
      mocks.rpc.mockResolvedValueOnce({ data: [], error: null }).mockResolvedValueOnce({
        data: [{ email: 'ALICE@example.com', status: 'active' }],
        error: null,
      });

      const result = await inviteMembers(
        makeFormData({ emails: 'alice@example.com,bob@example.com', role: 'member' }),
      );

      expect(result).toEqual({ error: 'no_new_invitation', duplicates: 1, existingMembers: 1 });
      expect(mockSendInvitationEmail).not.toHaveBeenCalled();
    });

    it('reports when an invitation as admin requires the owner', async () => {
      mockAuthenticatedWithAccount();
      mocks.rpc.mockResolvedValue({
        data: null,
        error: { message: 'admin_invitation_requires_owner' },
      });
      const result = await inviteMembers(
        makeFormData({ emails: 'alice@example.com', role: 'admin' }),
      );
      expect(result.error).toBe('admin_invitation_requires_owner');
      expect(mockSendInvitationEmail).not.toHaveBeenCalled();
    });

    it('should report how many emails failed to be delivered', async () => {
      // Arrange
      mockAuthenticatedWithAccount();
      mocks.rpc.mockResolvedValue({
        data: [
          { email: 'alice@example.com', token: 'tok-a' },
          { email: 'bob@example.com', token: 'tok-b' },
        ],
        error: null,
      });
      // Cuerpo vacío en vez de mockResolvedValueOnce(undefined):
      // unicorn/no-useless-undefined marca ese argumento como error.
      mockSendInvitationEmail
        .mockImplementationOnce(async () => {})
        .mockRejectedValueOnce(new Error('provider rejected the recipient'));
      const fd = makeFormData({ emails: 'alice@example.com,bob@example.com', role: 'member' });

      // Act
      const result = await inviteMembers(fd);

      // Assert — la invitación existe, pero el email no salió: el usuario
      // tiene que enterarse en vez de que muera en un .catch().
      expect(result.success).toBe(true);
      expect(result.count).toBe(2);
      expect(result.failed).toBe(1);
    });

    it('should not lose an already-sent invitation when telemetry fails', async () => {
      // Arrange — captureServer resuelve el consentimiento con una query que no
      // está dentro de su propio try/catch, así que puede lanzar.
      mockAuthenticatedWithAccount();
      mocks.rpc.mockResolvedValue({
        data: [{ email: 'alice@example.com', token: 'tok-a' }],
        error: null,
      });
      mocks.captureServer.mockRejectedValueOnce(new Error('consent lookup failed'));
      const fd = makeFormData({ emails: 'alice@example.com', role: 'member' });

      // Act
      const result = await inviteMembers(fd);

      // Assert — el token en texto plano solo existe en esta llamada: si la
      // action abortara acá, la invitación quedaría 'pending' sin entregarse
      // nunca y el reintento chocaría con already_invited.
      expect(mockSendInvitationEmail).toHaveBeenCalledTimes(1);
      expect(result.success).toBe(true);
    });

    it('should report duplicates when only some emails were new', async () => {
      // Arrange — se piden 2, el RPC solo devuelve 1 (la otra ya estaba pendiente).
      mockAuthenticatedWithAccount();
      mocks.rpc.mockResolvedValue({
        data: [{ email: 'alice@example.com', token: 'tok-a' }],
        error: null,
      });
      const fd = makeFormData({ emails: 'alice@example.com,bob@example.com', role: 'member' });

      // Act
      const result = await inviteMembers(fd);

      // Assert
      expect(result.count).toBe(1);
      expect(result.duplicates).toBe(1);
      expect(result.failed).toBe(0);
    });
  });
});
