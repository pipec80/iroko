'use client';

import React, { useState, useTransition } from 'react';
import { LogOut, Pencil } from 'lucide-react';

import {
  listMySessions,
  renameSessionAction,
  revokeAllOtherSessionsAction,
  revokeSessionAction,
  type SessionRow,
} from '@/app/[locale]/dashboard/account/actions';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { SESSION_NAME_MAX_LENGTH } from '@/lib/auth/session-details';

type Labels = {
  heading: string;
  description: string;
  device: string;
  ip: string;
  last_active: string;
  aal: string;
  actions: string;
  revoke: string;
  revoke_all_others: string;
  current_badge: string;
  none: string;
  session_revoked: string;
  other_sessions_revoked: string;
  error: string;
  device_unknown: string;
  device_iphone: string;
  device_android: string;
  device_windows: string;
  device_macos: string;
  device_linux: string;
  device_browser: string;
  location: string;
  location_unknown: string;
  rename: string;
  rename_label: string;
  rename_save: string;
  rename_cancel: string;
  privacy_note: string;
  session_renamed: string;
  name_too_long: string;
};

function summarizeOs(ua: string | null | undefined, labels: Labels): string | undefined {
  if (!ua) return;
  if (/iPhone/i.test(ua)) return labels.device_iphone;
  if (/Android/i.test(ua)) return labels.device_android;
  if (/Windows NT/i.test(ua)) return labels.device_windows;
  if (/Macintosh/i.test(ua)) return labels.device_macos;
  if (/Linux/i.test(ua)) return labels.device_linux;
  if (/^Mozilla\//i.test(ua)) return labels.device_browser;
}

// Order matters: Edge and Opera also announce Chrome; Chrome also announces Safari.
const BROWSERS: [RegExp, string][] = [
  [/Edg(e|A|iOS)?\//, 'Edge'],
  [/OPR\/|Opera/, 'Opera'],
  [/Firefox\/|FxiOS\//, 'Firefox'],
  [/Chrome\/|CriOS\//, 'Chrome'],
  [/Safari\//, 'Safari'],
];

function summarizeBrowser(ua: string | null | undefined): string | undefined {
  if (!ua) return;
  return BROWSERS.find(([pattern]) => pattern.test(ua))?.[1];
}

/** Operating system and browser, e.g. "Windows · Chrome". */
function summarizePlatform(ua: string | null | undefined, labels: Labels): string | undefined {
  const os = summarizeOs(ua, labels);
  if (!os) return;
  const browser = summarizeBrowser(ua);
  return browser && os !== labels.device_browser ? `${os} · ${browser}` : os;
}

function formatDate(value: string | null, locale: string): string {
  if (!value) return '—';
  try {
    return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(
      new Date(value),
    );
  } catch {
    return value;
  }
}

function countryName(code: string, locale: string): string {
  try {
    return new Intl.DisplayNames([locale], { type: 'region' }).of(code) ?? code;
  } catch {
    return code;
  }
}

function formatLocation(session: SessionRow, locale: string): string | null {
  const country = session.country ? countryName(session.country, locale) : null;
  const parts = [session.city, country].filter(Boolean);
  return parts.length > 0 ? parts.join(', ') : null;
}

// Stable identity: React calls it only when the element mounts.
function focusOnMount(element: HTMLElement | null) {
  element?.focus();
}

type Props = {
  sessions: SessionRow[];
  currentSessionId: string | null;
  currentUserAgent?: string | null;
  locale: string;
  labels: Labels;
};

export function SessionsTabClient({
  sessions,
  currentSessionId,
  currentUserAgent,
  locale,
  labels,
}: Props) {
  const [flash, setFlash] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const [restoreFocusId, setRestoreFocusId] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const [local, setLocal] = useState({ source: sessions, rows: sessions });
  const localSessions = local.source === sessions ? local.rows : sessions;

  async function refreshSessions(success: string) {
    try {
      const rows = await listMySessions();
      setLocal({ source: sessions, rows });
      setError(null);
      setFlash(success);
    } catch {
      setError(labels.error);
      setFlash(null);
    }
  }

  function showError(message: string) {
    setError(message);
    setFlash(null);
  }

  const handleRevoke = (id: string) => {
    startTransition(async () => {
      try {
        const result = await revokeSessionAction(id);
        if (!result.error) {
          await refreshSessions(labels.session_revoked);
          return;
        }
      } catch {
        // Transport and unexpected action failures show the same safe feedback.
      }
      showError(labels.error);
    });
  };

  const handleRevokeAllOthers = () => {
    startTransition(async () => {
      try {
        const result = await revokeAllOtherSessionsAction();
        if (!result.error) {
          await refreshSessions(labels.other_sessions_revoked);
          return;
        }
      } catch {
        // Transport and unexpected action failures show the same safe feedback.
      }
      showError(labels.error);
    });
  };

  const handleRename = () => {
    if (!editing) return;
    const { id, name } = editing;
    startTransition(async () => {
      try {
        const result = await renameSessionAction(id, name);
        if (!result.error) {
          setEditing(null);
          setRestoreFocusId(id);
          await refreshSessions(labels.session_renamed);
          return;
        }
        showError(result.error === 'session_name_too_long' ? labels.name_too_long : labels.error);
        return;
      } catch {
        // Transport and unexpected action failures show the same safe feedback.
      }
      showError(labels.error);
    });
  };

  return (
    <Card className="border-outline-variant/10 rounded-3xl">
      <CardHeader className="flex flex-col items-start justify-between gap-4 sm:flex-row">
        <div>
          <CardTitle>{labels.heading}</CardTitle>
          <CardDescription>{labels.description}</CardDescription>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={handleRevokeAllOthers}
          disabled={isPending || localSessions.length <= 1}>
          <LogOut className="size-[14px]" strokeWidth={1.5} />
          {labels.revoke_all_others}
        </Button>
      </CardHeader>
      <CardContent>
        {flash && (
          <p role="status" className="text-primary mb-4 text-sm">
            {flash}
          </p>
        )}
        {error && (
          <p role="alert" className="text-error mb-4 text-sm">
            {error}
          </p>
        )}
        {localSessions.length === 0 ?
          <p className="text-on-surface-variant text-sm">{labels.none}</p>
        : <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead>
                <tr className="border-outline-variant/10 text-on-surface-variant border-b text-left text-xs uppercase">
                  <th className="py-2 pr-4">{labels.device}</th>
                  <th className="py-2 pr-4">{labels.location}</th>
                  <th className="py-2 pr-4">{labels.last_active}</th>
                  <th className="py-2 pr-4">{labels.aal}</th>
                  <th className="py-2 pr-4 text-right">{labels.actions}</th>
                </tr>
              </thead>
              <tbody>
                {localSessions.map((s) => {
                  const isCurrent = s.id === currentSessionId;
                  const platform =
                    summarizePlatform(s.user_agent, labels) ??
                    (isCurrent ? summarizePlatform(currentUserAgent, labels) : undefined) ??
                    labels.device_unknown;
                  const location = formatLocation(s, locale);
                  const isEditing = editing?.id === s.id;
                  return (
                    <tr
                      key={s.id}
                      data-testid="session-item"
                      className="border-outline-variant/5 border-b last:border-b-0">
                      <td className="py-3 pr-4 align-top">
                        {isEditing ?
                          <form
                            onSubmit={(event) => {
                              event.preventDefault();
                              handleRename();
                            }}
                            className="flex items-center gap-2">
                            <Input
                              ref={focusOnMount}
                              aria-label={labels.rename_label}
                              value={editing.name}
                              maxLength={SESSION_NAME_MAX_LENGTH}
                              onChange={(event) =>
                                setEditing({ id: s.id, name: event.target.value })
                              }
                              className="h-8 max-w-56"
                            />
                            <Button type="submit" size="sm" disabled={isPending}>
                              {labels.rename_save}
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              onClick={() => {
                                setEditing(null);
                                setRestoreFocusId(s.id);
                              }}>
                              {labels.rename_cancel}
                            </Button>
                          </form>
                        : <div className="flex items-center gap-1">
                            <span className="font-medium">{s.device_name ?? platform}</span>
                            <Button
                              type="button"
                              size="icon"
                              variant="ghost"
                              ref={restoreFocusId === s.id ? focusOnMount : undefined}
                              aria-label={labels.rename}
                              title={labels.rename}
                              className="size-7"
                              onClick={() => {
                                setRestoreFocusId(null);
                                setEditing({ id: s.id, name: s.device_name ?? '' });
                              }}>
                              <Pencil className="size-3.5" strokeWidth={1.5} />
                            </Button>
                          </div>
                        }
                        {s.device_name && (
                          <div className="text-on-surface-variant text-xs">{platform}</div>
                        )}
                        {isCurrent && (
                          <span className="bg-primary/10 text-primary mt-1 inline-block rounded-full px-2 py-0.5 text-[10px] font-bold">
                            {labels.current_badge}
                          </span>
                        )}
                      </td>
                      <td className="py-3 pr-4 align-top text-xs">
                        <div>{location ?? labels.location_unknown}</div>
                        <div className="text-on-surface-variant font-mono">
                          {labels.ip} {s.ip ?? '—'}
                        </div>
                      </td>
                      <td className="py-3 pr-4 align-top text-xs">
                        {formatDate(s.last_active_at ?? s.updated_at ?? s.created_at, locale)}
                      </td>
                      <td className="py-3 pr-4 align-top text-xs">{s.aal ?? '—'}</td>
                      <td className="py-3 pr-4 text-right align-top">
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => handleRevoke(s.id)}
                          disabled={isPending || !currentSessionId || isCurrent}
                          className="text-error">
                          {labels.revoke}
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        }
        <p className="text-on-surface-variant mt-4 text-xs">{labels.privacy_note}</p>
      </CardContent>
    </Card>
  );
}
