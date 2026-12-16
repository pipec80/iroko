import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const actions = vi.hoisted(() => ({
  revokeSessionAction: vi.fn(),
  renameSessionAction: vi.fn(),
  revokeAllOtherSessionsAction: vi.fn(),
  listMySessions: vi.fn(),
}));

vi.mock('@/app/[locale]/dashboard/account/actions', () => actions);

import { SessionsTabClient } from '../sessions-tab-client';

const labels = {
  heading: 'Sessions',
  description: 'Devices',
  device: 'Device',
  ip: 'IP',
  last_active: 'Last active',
  aal: 'Level',
  actions: 'Actions',
  revoke: 'Revoke',
  revoke_all_others: 'Revoke others',
  current_badge: 'Current',
  none: 'None',
  session_revoked: 'Revoked',
  other_sessions_revoked: 'Others revoked',
  error: 'Could not refresh sessions',
  device_unknown: 'Unknown',
  device_iphone: 'iPhone',
  device_android: 'Android',
  device_windows: 'Windows',
  device_macos: 'macOS',
  device_linux: 'Linux',
  device_browser: 'Browser',
  location: 'Location',
  location_unknown: 'Unknown location',
  rename: 'Rename',
  rename_label: 'Device name',
  rename_save: 'Save',
  rename_cancel: 'Cancel',
  privacy_note: 'City is approximate and only visible to you.',
  session_renamed: 'Renamed',
  name_too_long: 'Too long',
};

function makeSession(id: string) {
  return {
    id,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: null,
    not_after: null,
    user_agent: id,
    ip: null,
    aal: 'aal1',
    last_active_at: null,
    device_name: null,
    city: null,
    country: null,
  };
}

const older = makeSession('older');
const current = makeSession('current');
const sessions = [older, current];

const CHROME_ON_WINDOWS =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

function revokeButton(row: HTMLElement | undefined) {
  if (!row) throw new Error('missing session row');
  return within(row).getByRole('button', { name: 'Revoke' }) as HTMLButtonElement;
}

describe('SessionsTabClient', () => {
  beforeEach(() => vi.clearAllMocks());

  it('uses the current browser for a legacy Node session and leaves other devices independent', () => {
    render(
      <SessionsTabClient
        sessions={[
          { ...older, user_agent: 'node' },
          { ...current, user_agent: 'node' },
          { ...older, id: 'mobile', user_agent: 'Mozilla/5.0 (iPhone)' },
        ]}
        currentSessionId="current"
        currentUserAgent="Mozilla/5.0 (Windows NT 10.0; Win64; x64)"
        locale="en"
        labels={labels}
      />,
    );
    const rows = screen.getAllByTestId('session-item');
    expect(rows[0]?.textContent).toContain('Unknown');
    expect(rows[1]?.textContent).toContain('Windows');
    expect(rows[2]?.textContent).toContain('iPhone');
    expect(screen.queryByText('node')).toBeNull();
  });

  it('marks and protects the verified current session by ID, regardless of order', () => {
    render(
      <SessionsTabClient
        sessions={sessions}
        currentSessionId="current"
        locale="en"
        labels={labels}
      />,
    );
    const rows = screen.getAllByTestId('session-item');
    expect(rows[0]?.textContent).not.toContain('Current');
    expect(rows[1]?.textContent).toContain('Current');
    expect(revokeButton(rows[0]).disabled).toBe(false);
    expect(revokeButton(rows[1]).disabled).toBe(true);
  });

  it('does not guess a current session when the verified claim is absent', () => {
    render(
      <SessionsTabClient sessions={sessions} currentSessionId={null} locale="en" labels={labels} />,
    );
    const rows = screen.getAllByTestId('session-item');
    expect(rows.every((row) => !row.textContent?.includes('Current'))).toBe(true);
    expect(rows.every((row) => revokeButton(row).disabled)).toBe(true);
  });

  it('requeries after revoking other sessions and displays the returned survivors', async () => {
    actions.revokeAllOtherSessionsAction.mockResolvedValue({ success: 'other_sessions_revoked' });
    actions.listMySessions.mockResolvedValue([sessions[1]]);
    render(
      <SessionsTabClient
        sessions={sessions}
        currentSessionId="current"
        locale="en"
        labels={labels}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Revoke others' }));
    await waitFor(() => expect(screen.getAllByTestId('session-item')).toHaveLength(1));
    expect(screen.getByText('Others revoked')).toBeTruthy();
  });

  it('preserves visible rows and reports a refresh failure', async () => {
    actions.revokeAllOtherSessionsAction.mockResolvedValue({ success: 'other_sessions_revoked' });
    actions.listMySessions.mockRejectedValue(new Error('synthetic database detail'));
    render(
      <SessionsTabClient
        sessions={sessions}
        currentSessionId="current"
        locale="en"
        labels={labels}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Revoke others' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(labels.error));
    expect(screen.getAllByTestId('session-item')).toHaveLength(2);
    expect(screen.queryByText('synthetic database detail')).toBeNull();
  });

  it.each(['single', 'others'] as const)(
    'reports a rejected %s action without dropping rows',
    async (target) => {
      actions.revokeSessionAction.mockRejectedValue(new Error('transport detail'));
      actions.revokeAllOtherSessionsAction.mockRejectedValue(new Error('transport detail'));
      render(
        <SessionsTabClient
          sessions={sessions}
          currentSessionId="current"
          locale="en"
          labels={labels}
        />,
      );
      fireEvent.click(
        target === 'single' ?
          (screen.getAllByRole('button', { name: 'Revoke' })[0] as HTMLElement)
        : screen.getByRole('button', { name: 'Revoke others' }),
      );
      await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(labels.error));
      expect(screen.getAllByTestId('session-item')).toHaveLength(2);
      expect(actions.listMySessions).not.toHaveBeenCalled();
    },
  );

  it('shows the platform as operating system and browser', () => {
    render(
      <SessionsTabClient
        sessions={[{ ...older, user_agent: CHROME_ON_WINDOWS }]}
        currentSessionId="current"
        locale="en"
        labels={labels}
      />,
    );
    expect(screen.getByTestId('session-item').textContent).toContain('Windows · Chrome');
  });

  it('shows the chosen device name while keeping the platform visible', () => {
    render(
      <SessionsTabClient
        sessions={[{ ...older, user_agent: CHROME_ON_WINDOWS, device_name: 'Office PC' }]}
        currentSessionId="current"
        locale="en"
        labels={labels}
      />,
    );
    const row = screen.getByTestId('session-item');
    expect(within(row).getByText('Office PC')).toBeTruthy();
    expect(row.textContent).toContain('Windows · Chrome');
  });

  it('shows the approximate city with the country name, or an unknown location', () => {
    render(
      <SessionsTabClient
        sessions={[
          { ...older, city: 'Santiago', country: 'CL' },
          { ...current, city: null, country: null },
        ]}
        currentSessionId="current"
        locale="en"
        labels={labels}
      />,
    );
    const rows = screen.getAllByTestId('session-item');
    expect(rows[0]?.textContent).toContain('Santiago, Chile');
    expect(rows[1]?.textContent).toContain('Unknown location');
    expect(screen.getByText(labels.privacy_note)).toBeTruthy();
  });

  it('uses the last activity, including token refreshes, for the activity column', () => {
    render(
      <SessionsTabClient
        sessions={[
          {
            ...older,
            updated_at: '2026-01-01T00:00:00Z',
            last_active_at: '2026-03-15T12:00:00Z',
          },
        ]}
        currentSessionId="current"
        locale="en"
        labels={labels}
      />,
    );
    expect(screen.getByTestId('session-item').textContent).toContain('Mar 15, 2026');
  });

  it('renames a session and shows the refreshed name', async () => {
    actions.renameSessionAction.mockResolvedValue({ success: 'session_renamed' });
    actions.listMySessions.mockResolvedValue([{ ...older, device_name: 'Laptop' }]);
    render(
      <SessionsTabClient
        sessions={[older]}
        currentSessionId="current"
        locale="en"
        labels={labels}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
    fireEvent.change(screen.getByLabelText('Device name'), { target: { value: 'Laptop' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Renamed'));
    expect(actions.renameSessionAction).toHaveBeenCalledWith('older', 'Laptop');
    expect(within(screen.getByTestId('session-item')).getByText('Laptop')).toBeTruthy();
  });

  it('reports a name that is too long without leaving edit mode', async () => {
    actions.renameSessionAction.mockResolvedValue({ error: 'session_name_too_long' });
    render(
      <SessionsTabClient
        sessions={[older]}
        currentSessionId="current"
        locale="en"
        labels={labels}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Too long'));
    expect(screen.getByLabelText('Device name')).toBeTruthy();
    expect(actions.listMySessions).not.toHaveBeenCalled();
  });

  it('moves focus into the name field and back to the rename button on cancel', () => {
    render(
      <SessionsTabClient
        sessions={[older]}
        currentSessionId="current"
        locale="en"
        labels={labels}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
    expect(document.activeElement).toBe(screen.getByLabelText('Device name'));

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Rename' }));
  });
});
