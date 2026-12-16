'use client';

import { useEffect } from 'react';

const RELEASE_DELAY_MS = 120;

function scrollRatio(element: HTMLElement) {
  const max = element.scrollHeight - element.clientHeight;
  return max > 0 ? element.scrollTop / max : 0;
}

/** Keeps two scroll containers at the same relative position while `enabled`. */
export function useScrollSync(
  first: HTMLElement | null,
  second: HTMLElement | null,
  enabled: boolean,
) {
  useEffect(() => {
    if (!enabled || !first || !second) return;
    let driver: HTMLElement | null = null;
    let release: ReturnType<typeof setTimeout> | undefined;
    const follow = (source: HTMLElement, target: HTMLElement) => () => {
      if (driver && driver !== source) return;
      driver = source;
      target.scrollTop = scrollRatio(source) * (target.scrollHeight - target.clientHeight);
      clearTimeout(release);
      release = setTimeout(() => {
        driver = null;
      }, RELEASE_DELAY_MS);
    };
    const onFirst = follow(first, second);
    const onSecond = follow(second, first);
    first.addEventListener('scroll', onFirst, { passive: true });
    second.addEventListener('scroll', onSecond, { passive: true });
    return () => {
      clearTimeout(release);
      first.removeEventListener('scroll', onFirst);
      second.removeEventListener('scroll', onSecond);
    };
  }, [first, second, enabled]);
}
