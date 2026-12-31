import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import AdminAccountsPage from '../page';
import AdminAccountDetailPage from '../[accountId]/page';

const { getAdminAccount, getAdminAccounts } = vi.hoisted(() => ({
  getAdminAccount: vi.fn(),
  getAdminAccounts: vi.fn(),
}));

vi.mock('../actions', () => ({ getAdminAccount, getAdminAccounts }));
vi.mock('../[accountId]/impersonate-button', () => ({ ImpersonateButton: () => null }));
vi.mock('../accounts-table', () => ({
  AccountsTable: ({ initialEntries }: { initialEntries: unknown[] }) => (
    <div>Accounts loaded: {initialEntries.length}</div>
  ),
}));
vi.mock('next-intl/server', () => ({
  getTranslations: async () => (key: string) => key,
  setRequestLocale: vi.fn(),
}));

const props = { params: Promise.resolve({ locale: 'es' }) };

describe('AdminAccountDetailPage initial read', () => {
  const detailProps = { params: Promise.resolve({ locale: 'es', accountId: 'test-account' }) };

  it.each([undefined, 'validation_error', 'not_platform_admin', 'mfa_required'])(
    'returns 404 for an absent account or %s',
    async (error) => {
      getAdminAccount.mockResolvedValue({ data: null, error });
      await expect(AdminAccountDetailPage(detailProps)).rejects.toThrow(
        'NEXT_HTTP_ERROR_FALLBACK;404',
      );
    },
  );

  it('sends a failed read to the retry boundary without exposing provider details', async () => {
    getAdminAccount.mockResolvedValue({ data: null, error: 'upstream unavailable' });
    await expect(AdminAccountDetailPage(detailProps)).rejects.toThrow(
      /^Could not load admin account$/,
    );
  });
});

describe('AdminAccountsPage initial read', () => {
  it('renders a successful empty page', async () => {
    getAdminAccounts.mockResolvedValue({ data: { entries: [], nextCursor: null } });

    render(await AdminAccountsPage(props));

    expect(screen.getByText('Accounts loaded: 0')).toBeTruthy();
  });

  it.each(['not_platform_admin', 'mfa_required'])('returns 404 for %s', async (error) => {
    getAdminAccounts.mockResolvedValue({ data: null, error });

    await expect(AdminAccountsPage(props)).rejects.toThrow('NEXT_HTTP_ERROR_FALLBACK;404');
  });

  it('sends a failed read to the retry boundary without exposing provider details', async () => {
    getAdminAccounts.mockResolvedValue({ data: null, error: 'upstream unavailable' });

    await expect(AdminAccountsPage(props)).rejects.toThrow(/^Could not load admin accounts$/);
  });
});
