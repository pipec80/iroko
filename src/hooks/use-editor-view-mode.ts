'use client';

import { useSyncExternalStore } from 'react';

export type EditorViewMode = 'editor' | 'split' | 'preview';

const DEFAULT_MODE: EditorViewMode = 'split';
const VIEW_MODES: readonly EditorViewMode[] = ['editor', 'split', 'preview'];
const listeners = new Set<() => void>();
/** Fallback when localStorage is unavailable (private mode, quota): lasts for the page session. */
const sessionModes = new Map<string, EditorViewMode>();

const storageKey = (userId: string) => `iroko:doc-editor-view:${userId}`;

function isViewMode(value: unknown): value is EditorViewMode {
  return VIEW_MODES.includes(value as EditorViewMode);
}

function readMode(key: string): EditorViewMode {
  try {
    const stored = localStorage.getItem(key);
    if (isViewMode(stored)) return stored;
  } catch {
    // localStorage is blocked: fall back to the in-memory choice below.
  }
  return sessionModes.get(key) ?? DEFAULT_MODE;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener('storage', listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
}

/**
 * Per-user editor layout (editor / split / preview) persisted in localStorage.
 * Uses `useSyncExternalStore` so the server render and hydration always see the default.
 */
export function useEditorViewMode(userId: string) {
  const key = storageKey(userId);
  const mode = useSyncExternalStore(
    subscribe,
    () => readMode(key),
    () => DEFAULT_MODE,
  );
  function setMode(next: EditorViewMode) {
    try {
      localStorage.setItem(key, next);
      sessionModes.delete(key);
    } catch {
      // Persistence is best-effort; keep the choice in memory for this page session.
      sessionModes.set(key, next);
    }
    for (const listener of listeners) listener();
  }
  return [mode, setMode] as const;
}
