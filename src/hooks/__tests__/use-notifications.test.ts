import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';

// ── Mocks ──────────────────────────────────────────────────────────────────

const mocks = vi.hoisted(() => {
  // Resultado de la query inicial
  const queryResult = {
    current: { data: [] as unknown[], error: null as Error | null },
  };

  // Resultado de rpc mark_notifications_read
  const rpcResult = { current: { error: null as Error | null } };

  // Canal Realtime simulado
  const channel = {
    state: 'closed' as string,
    on: vi.fn().mockReturnThis(),
    subscribe: vi.fn().mockImplementation(function (this: { state: string }) {
      this.state = 'joined';
      return this;
    }),
  };

  const setAuth = vi.fn().mockImplementation(async () => {});
  const removeChannel = vi.fn().mockImplementation(async () => {});
  const disconnect = vi.fn().mockResolvedValue('ok');
  const getClaims = vi.fn();
  const signOut = vi.fn();
  const router = { replace: vi.fn(), refresh: vi.fn() };

  const selectBuilder = {
    eq: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(),
    limit: vi.fn().mockImplementation(() => Promise.resolve(queryResult.current)),
  };

  const from = vi.fn().mockReturnValue({ select: vi.fn().mockReturnValue(selectBuilder) });
  const rpc = vi.fn().mockImplementation(() => Promise.resolve(rpcResult.current));
  const channelFn = vi.fn().mockReturnValue(channel);

  return {
    queryResult,
    rpcResult,
    channel,
    from,
    rpc,
    channelFn,
    setAuth,
    removeChannel,
    disconnect,
    getClaims,
    signOut,
    router,
    selectBuilder,
  };
});

vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

vi.mock('@/i18n/routing', () => ({ useRouter: () => mocks.router }));

vi.mock('@/lib/supabase/client', () => ({
  createClient: vi.fn().mockReturnValue({
    from: mocks.from,
    rpc: mocks.rpc,
    channel: mocks.channelFn,
    realtime: { setAuth: mocks.setAuth, disconnect: mocks.disconnect },
    removeChannel: mocks.removeChannel,
    auth: { getClaims: mocks.getClaims, signOut: mocks.signOut },
  }),
}));

import { useNotifications } from '../use-notifications';
import type { Notification } from '../use-notifications';

const USER_ID = 'user-uuid-abc';

const MOCK_NOTIF: Notification = {
  id: 'notif-1',
  type: 'info',
  title: 'Bienvenido',
  body: null,
  link: null,
  read_at: null,
  created_at: '2026-06-18T10:00:00Z',
};

// ── Tests ──────────────────────────────────────────────────────────────────

describe('useNotifications', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.setAuth.mockResolvedValue(undefined);
    mocks.queryResult.current = { data: [], error: null };
    mocks.rpcResult.current = { error: null };
    mocks.channel.state = 'closed';
  });

  it('does not subscribe after cleanup wins the setAuth race', async () => {
    let resolveAuth!: () => void;
    mocks.setAuth.mockImplementationOnce(
      () => new Promise<void>((resolve) => (resolveAuth = resolve)),
    );
    const { unmount } = renderHook(() => useNotifications(USER_ID));
    unmount();
    await act(async () => resolveAuth());
    expect(mocks.channel.subscribe).not.toHaveBeenCalled();
    expect(mocks.removeChannel).toHaveBeenCalledWith(mocks.channel);
  });

  it('keeps the current browser connected when a different session is revoked', async () => {
    mocks.getClaims.mockResolvedValue({ data: { claims: { sub: USER_ID, session_id: 'here' } } });
    renderHook(() => useNotifications(USER_ID));
    await act(async () => {});
    const receive = mocks.channel.on.mock.calls.find(
      ([, filter]) => filter.event === 'session_revoked',
    )?.[2] as (message: { payload: { session_id: string } }) => void;

    await act(async () => receive({ payload: { session_id: 'other' } }));
    expect(mocks.getClaims).toHaveBeenCalledOnce();
    expect(mocks.disconnect).not.toHaveBeenCalled();
    expect(mocks.signOut).not.toHaveBeenCalled();
  });

  it('disconnects before signing out the browser session and returning to login', async () => {
    mocks.getClaims.mockResolvedValue({ data: { claims: { sub: USER_ID, session_id: 'here' } } });
    mocks.signOut.mockResolvedValue({ error: null });
    renderHook(() => useNotifications(USER_ID));
    await act(async () => {});
    const receive = mocks.channel.on.mock.calls.find(
      ([, filter]) => filter.event === 'session_revoked',
    )?.[2] as (message: { payload: { session_id: string } }) => void;

    await act(async () => receive({ payload: { session_id: 'here' } }));
    expect(mocks.disconnect).toHaveBeenCalledBefore(mocks.signOut);
    expect(mocks.signOut).toHaveBeenCalledExactlyOnceWith({ scope: 'local' });
    expect(mocks.router.replace).toHaveBeenCalledWith({
      pathname: '/login',
      query: { next: '/' },
    });
  });

  it('does not subscribe or reject unhandled when realtime auth fails', async () => {
    mocks.setAuth.mockRejectedValueOnce(new Error('synthetic auth failure'));
    renderHook(() => useNotifications(USER_ID));
    await act(async () => {});
    expect(mocks.channel.subscribe).not.toHaveBeenCalled();
  });

  it('should load initial notifications on mount', async () => {
    mocks.queryResult.current = { data: [MOCK_NOTIF], error: null };

    const { result } = renderHook(() => useNotifications(USER_ID));

    // Esperar a que se resuelva el efecto asíncrono
    await act(async () => {});

    expect(result.current.notifications).toHaveLength(1);
    expect(result.current.notifications[0]?.id).toBe('notif-1');
  });

  it('should report unreadCount = 0 when all notifications are read', async () => {
    mocks.queryResult.current = {
      data: [{ ...MOCK_NOTIF, read_at: '2026-06-18T11:00:00Z' }],
      error: null,
    };

    const { result } = renderHook(() => useNotifications(USER_ID));
    await act(async () => {});

    expect(result.current.unreadCount).toBe(0);
  });

  it('should report unreadCount = 1 when one notification is unread', async () => {
    mocks.queryResult.current = { data: [MOCK_NOTIF], error: null };

    const { result } = renderHook(() => useNotifications(USER_ID));
    await act(async () => {});

    expect(result.current.unreadCount).toBe(1);
  });

  it('should subscribe to the correct realtime channel', async () => {
    renderHook(() => useNotifications(USER_ID));
    await act(async () => {});

    expect(mocks.channelFn).toHaveBeenCalledWith(
      `user:${USER_ID}:notifications`,
      expect.objectContaining({ config: expect.objectContaining({ private: true }) }),
    );
    expect(mocks.channel.on).toHaveBeenCalledWith(
      'broadcast',
      { event: 'notification_created' },
      expect.any(Function),
    );
  });

  it('keeps a broadcast that arrives before the initial snapshot completes', async () => {
    let resolveSnapshot!: (value: typeof mocks.queryResult.current) => void;
    mocks.selectBuilder.limit.mockImplementationOnce(
      () => new Promise<typeof mocks.queryResult.current>((resolve) => (resolveSnapshot = resolve)),
    );
    const { result } = renderHook(() => useNotifications(USER_ID));
    await act(async () => {});

    const receive = mocks.channel.on.mock.calls[0]?.[2] as (message: {
      payload: Notification;
    }) => void;
    act(() => receive({ payload: MOCK_NOTIF }));
    await act(async () => resolveSnapshot({ data: [], error: null }));

    expect(result.current.notifications).toEqual([MOCK_NOTIF]);
  });

  it('ignores a repeated broadcast without resetting its confirmed read status', async () => {
    const read = { ...MOCK_NOTIF, read_at: '2026-06-18T11:00:00Z' };
    mocks.queryResult.current = { data: [read], error: null };
    const { result } = renderHook(() => useNotifications(USER_ID));
    await act(async () => {});

    const receive = mocks.channel.on.mock.calls[0]?.[2] as (message: {
      payload: Notification;
    }) => void;
    act(() => receive({ payload: MOCK_NOTIF }));

    expect(result.current.notifications).toEqual([read]);
    expect(result.current.unreadCount).toBe(0);
  });

  it('reloads the snapshot on join and rejoin, replacing deleted rows and finding missed alerts', async () => {
    const missed = { ...MOCK_NOTIF, id: 'missed', created_at: '2026-06-18T12:00:00Z' };
    mocks.queryResult.current = { data: [MOCK_NOTIF], error: null };
    const { result } = renderHook(() => useNotifications(USER_ID));
    await act(async () => {});
    expect(mocks.channel.subscribe).toHaveBeenCalledWith(expect.any(Function));
    const status = mocks.channel.subscribe.mock.calls[0]?.[0] as (status: string) => void;
    await act(async () => status('SUBSCRIBED'));

    mocks.queryResult.current = { data: [missed], error: null };
    await act(async () => status('CLOSED'));
    await act(async () => status('SUBSCRIBED'));

    expect(mocks.selectBuilder.limit).toHaveBeenCalledTimes(3);
    expect(result.current.notifications).toEqual([missed]);
  });

  it('should mark notifications as read via RPC and update local state', async () => {
    mocks.queryResult.current = { data: [MOCK_NOTIF], error: null };

    const { result } = renderHook(() => useNotifications(USER_ID));
    await act(async () => {});

    await act(async () => {
      await result.current.markAsRead(['notif-1']);
    });

    expect(mocks.rpc).toHaveBeenCalledWith('mark_notifications_read', { p_ids: ['notif-1'] });
    expect(result.current.notifications[0]?.read_at).not.toBeNull();
    expect(result.current.unreadCount).toBe(0);
  });

  it('should cleanup the realtime channel on unmount', async () => {
    const { unmount } = renderHook(() => useNotifications(USER_ID));
    await act(async () => {});

    unmount();

    expect(mocks.removeChannel).toHaveBeenCalled();
  });
});

describe('notification identity boundary', () => {
  it('hides A immediately while B initial load remains pending', async () => {
    mocks.queryResult.current = { data: [MOCK_NOTIF], error: null };
    const { result, rerender } = renderHook(({ userId }) => useNotifications(userId), {
      initialProps: { userId: 'A' },
    });
    await act(async () => {});
    expect(result.current.notifications[0]?.id).toBe(MOCK_NOTIF.id);
    mocks.selectBuilder.limit.mockImplementationOnce(() => new Promise(() => {}));
    rerender({ userId: 'B' });
    expect(result.current.notifications).toEqual([]);
    expect(result.current.unreadCount).toBe(0);
  });
});
