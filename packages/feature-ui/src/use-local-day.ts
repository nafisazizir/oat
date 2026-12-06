'use client';

import { localDay } from '@oat/editor/task-dates';
import { useEffect, useState } from 'react';

function msUntilNextLocalMidnight(now = new Date()): number {
  const next = new Date(now);
  next.setHours(24, 0, 0, 0);
  return next.getTime() - now.getTime();
}

/**
 * The viewer's local day (`YYYY-MM-DD`), kept current for pages left open: it moves on at local midnight and
 * re-checks when the tab becomes visible again (timers are throttled in the background and paused in sleep).
 */
export function useLocalDay(): string {
  const [day, setDay] = useState(() => localDay());

  useEffect(() => {
    const sync = () => setDay(localDay());
    let timer: ReturnType<typeof setTimeout>;
    const schedule = () => {
      timer = setTimeout(() => {
        sync();
        schedule();
      }, msUntilNextLocalMidnight());
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') sync();
    };

    sync();
    schedule();
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, []);

  return day;
}
