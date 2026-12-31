import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import ActivityPage from '@/app/[locale]/dashboard/activity/page';
import MembersPage from '@/app/[locale]/dashboard/members/page';

const { auditLogs, teamMembers } = vi.hoisted(() => ({
  auditLogs: vi.fn(),
  teamMembers: vi.fn(),
}));

vi.mock('@/app/[locale]/dashboard/activity/actions', () => ({
  getAccountAuditLogs: auditLogs,
}));
vi.mock('@/app/[locale]/dashboard/team/actions', () => ({
  getTeamMembers: teamMembers,
}));
vi.mock('next-intl/server', () => ({
  getTranslations: async () => (key: string) => key,
  setRequestLocale: vi.fn(),
}));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: null } }) } }),
}));
vi.mock('@/lib/user-timezone', () => ({ getUserTimezone: async () => 'UTC' }));
vi.mock('@/lib/active-account', () => ({
  getActiveAccountId: async () => null,
  getActiveAccountRole: async () => null,
}));
vi.mock('@/components/dashboard/activity/audit-log-table', () => ({
  AuditLogTable: () => <div>Activity table</div>,
}));
vi.mock('@/components/dashboard/members/members-table', () => ({
  MembersTable: () => <div>Members table</div>,
}));
vi.mock('@/components/dashboard/members/leave-team-button', () => ({
  LeaveTeamButton: () => null,
}));
vi.mock('@/components/dashboard/team/invite-dialog', () => ({
  InviteDialog: () => null,
}));

const props = { params: Promise.resolve({ locale: 'es' }) };

describe('Activity initial read', () => {
  it('shows a valid empty page', async () => {
    auditLogs.mockResolvedValue({ data: { entries: [], nextCursor: null } });
    render(await ActivityPage(props));
    expect(screen.getByText('Activity table')).toBeTruthy();
  });

  it.each(['no_account', 'not_authorized'])('returns 404 for %s', async (error) => {
    auditLogs.mockResolvedValue({ data: null, error });
    await expect(ActivityPage(props)).rejects.toThrow('NEXT_HTTP_ERROR_FALLBACK;404');
  });

  it('sends a failed read to the retry boundary', async () => {
    auditLogs.mockResolvedValue({ data: null, error: 'fetch_failed' });
    await expect(ActivityPage(props)).rejects.toThrow('Could not load account activity');
  });
});

describe('Members initial read', () => {
  it('shows a valid empty page', async () => {
    teamMembers.mockResolvedValue({ data: [] });
    render(await MembersPage(props));
    expect(screen.getByText('Members table')).toBeTruthy();
  });

  it.each(['no_account', 'not_authorized'])('returns 404 for %s', async (error) => {
    teamMembers.mockResolvedValue({ data: [], error });
    await expect(MembersPage(props)).rejects.toThrow('NEXT_HTTP_ERROR_FALLBACK;404');
  });

  it('sends a failed read to the retry boundary', async () => {
    teamMembers.mockResolvedValue({ data: [], error: 'fetch_failed' });
    await expect(MembersPage(props)).rejects.toThrow('Could not load team members');
  });
});
