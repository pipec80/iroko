'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from '@/i18n/routing';

import { createClient } from '@/lib/supabase/client';
import type { NotificationType } from '@/lib/notifications';
import { logClient } from '@/lib/logger-client';

/** Notificación in-app tal como viene de la base de datos. */
export type Notification = {
  id: string;
  type: NotificationType;
  title: string;
  body: string | null;
  link: string | null;
  read_at: string | null;
  created_at: string;
};

const MAX_NOTIFICATIONS = 50;

function latestNotifications(items: Notification[]): Notification[] {
  return items
    .toSorted((left, right) => Date.parse(right.created_at) - Date.parse(left.created_at))
    .slice(0, MAX_NOTIFICATIONS);
}

/**
 * Suscribe al canal Realtime `user:{userId}:notifications` y carga las
 * notificaciones recientes del usuario.
 *
 * @param userId - UUID del usuario autenticado (`auth.users.id`)
 * @returns Estado de notificaciones, contador de no-leídas y helpers para marcarlas.
 */
export function useNotifications(userId: string) {
  const router = useRouter();
  const [owned, setOwned] = useState<{ userId: string; items: Notification[] }>({
    userId,
    items: [],
  });
  const notifications = owned.userId === userId ? owned.items : [];
  const ownerRef = useRef(userId);
  useEffect(() => {
    ownerRef.current = userId;
  }, [userId]);
  function setNotifications(update: (previous: Notification[]) => Notification[]) {
    if (ownerRef.current !== userId) return;
    setOwned((previous) => ({
      userId,
      items: update(previous.userId === userId ? previous.items : []),
    }));
  }
  const supabase = createClient();

  useEffect(() => {
    let active = true;
    let pendingSnapshot: Map<string, Notification> | null = null;

    async function closeRevokedSession() {
      if (!active || ownerRef.current !== userId) return;
      active = false;
      void supabase.realtime.disconnect().catch(() => {
        logClient.warn(
          { action: 'realtime_session_revoked', component: 'useNotifications' },
          'Could not disconnect Realtime before signing out',
        );
      });
      try {
        const { error } = await supabase.auth.signOut({ scope: 'local' });
        if (!error) {
          const { pathname, search } = window.location;
          router.replace({ pathname: '/login', query: { next: `${pathname}${search}` } });
          router.refresh();
          return;
        }
      } catch {
        // A full protected navigation lets the server verify the stale session.
      }
      window.location.reload();
    }

    async function handleSessionRevoked(sessionId: unknown) {
      if (!active || ownerRef.current !== userId || typeof sessionId !== 'string') return;
      const { data } = await supabase.auth.getClaims();
      if (data?.claims.sub === userId && data.claims.session_id === sessionId) {
        await closeRevokedSession();
      }
    }

    async function loadSnapshot() {
      const arrivals = new Map<string, Notification>(pendingSnapshot ?? []);
      pendingSnapshot = arrivals;
      const { data, error } = await supabase
        .from('notifications')
        .select('id, type, title, body, link, read_at, created_at')
        .eq('user_id', userId)
        .order('created_at', { ascending: false })
        .limit(MAX_NOTIFICATIONS);

      if (!active || ownerRef.current !== userId || pendingSnapshot !== arrivals) return;
      pendingSnapshot = null;
      if (error) {
        logClient.warn(
          { action: 'load_notifications', component: 'useNotifications' },
          error.message,
        );
        return;
      }
      if (!data) return;

      for (const row of data as Notification[]) arrivals.set(row.id, row);
      setOwned((previous) => {
        const displayed = previous.userId === userId ? previous.items : [];
        const readTimes = new Map(displayed.map(({ id, read_at }) => [id, read_at]));
        return {
          userId,
          items: latestNotifications(
            [...arrivals.values()].map((item) => ({
              ...item,
              read_at: item.read_at ?? readTimes.get(item.id) ?? null,
            })),
          ),
        };
      });
    }

    void loadSnapshot();
    const channel = supabase.channel(`user:${userId}:notifications`, {
      config: { private: true },
    });

    void supabase.realtime
      .setAuth()
      .then(() => {
        if (!active || ownerRef.current !== userId) return;
        channel
          .on(
            'broadcast',
            { event: 'notification_created' },
            (message: { payload: Notification }) => {
              if (!active || ownerRef.current !== userId) return;
              const item = message.payload;
              pendingSnapshot?.set(item.id, item);
              setOwned((previous) => {
                const displayed = previous.userId === userId ? previous.items : [];
                if (displayed.some(({ id }) => id === item.id)) return previous;
                return { userId, items: latestNotifications([item, ...displayed]) };
              });
            },
          )
          .on('broadcast', { event: 'session_revoked' }, (message) => {
            void handleSessionRevoked(message.payload?.session_id).catch(() => {
              if (active)
                logClient.warn(
                  { action: 'realtime_session_revoked', component: 'useNotifications' },
                  'Could not verify the revoked session',
                );
            });
          })
          .subscribe((status) => {
            // A successful join closes the snapshot gap, including after reconnect.
            if (active && ownerRef.current === userId && status === 'SUBSCRIBED') {
              void loadSnapshot();
            }
          });
      })
      .catch(() => {
        if (active)
          logClient.warn(
            { action: 'realtime_auth', component: 'useNotifications' },
            'Realtime authentication failed',
          );
      });

    return () => {
      active = false;
      void supabase.removeChannel(channel);
    };
  }, [userId, supabase, router]);

  const unreadCount = notifications.filter((n) => !n.read_at).length;

  /**
   * Marca las notificaciones con los IDs dados como leídas.
   * Actualiza el estado local optimísticamente y luego confirma con la RPC.
   *
   * @param ids - Array de UUIDs de notificaciones a marcar
   */
  async function markAsRead(ids: string[]): Promise<void> {
    if (!ids.length) return;
    const { error } = await supabase.rpc('mark_notifications_read', { p_ids: ids });
    if (error) throw error;
    setNotifications((prev) =>
      prev.map((n) => (ids.includes(n.id) ? { ...n, read_at: new Date().toISOString() } : n)),
    );
  }

  /** Marca todas las notificaciones no leídas como leídas. */
  async function markAllRead(): Promise<void> {
    const unreadIds = notifications.filter((n) => !n.read_at).map((n) => n.id);
    await markAsRead(unreadIds);
  }

  return { notifications, unreadCount, markAsRead, markAllRead };
}
