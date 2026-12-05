'use client';

import { useEffect, useState } from 'react';

export interface MeetingInterval {
  start: string;
  end: string;
}

const MAX_TIMEOUT_MS = 2_147_483_647;

/** True while `start <= nowMs < end`. */
export function isMeetingInProgress(meeting: MeetingInterval, nowMs: number): boolean {
  const startMs = Date.parse(meeting.start);
  const endMs = Date.parse(meeting.end);
  return Number.isFinite(startMs) && Number.isFinite(endMs) && startMs <= nowMs && nowMs < endMs;
}

/** True while `end > nowMs` (not yet ended). */
export function isMeetingActive(meeting: Pick<MeetingInterval, 'end'>, nowMs: number): boolean {
  const endMs = Date.parse(meeting.end);
  return Number.isFinite(endMs) && endMs > nowMs;
}

function nextLocalMidnightMs(nowMs: number): number {
  const next = new Date(nowMs);
  next.setHours(24, 0, 0, 0);
  return next.getTime();
}

/**
 * Earliest timestamp strictly after `nowMs` at which the Coming up view can change:
 * any meeting's start or end, or the next local midnight (for Today / Tomorrow labels).
 */
export function nextMeetingBoundaryMs(meetings: readonly MeetingInterval[], nowMs: number): number {
  let next = nextLocalMidnightMs(nowMs);
  for (const meeting of meetings) {
    const startMs = Date.parse(meeting.start);
    if (Number.isFinite(startMs) && startMs > nowMs && startMs < next) {
      next = startMs;
    }
    const endMs = Date.parse(meeting.end);
    if (Number.isFinite(endMs) && endMs > nowMs && endMs < next) {
      next = endMs;
    }
  }
  return next;
}

/**
 * Live clock for Coming up lists: wakes at the exact start/end boundary of the visible meetings
 * (and at local midnight), plus whenever the tab becomes visible again after background throttling.
 */
export function useUpcomingClock(meetings: readonly MeetingInterval[], enabled = true): number {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!enabled) return;
    const nextAt = nextMeetingBoundaryMs(meetings, nowMs);
    let timer: number | undefined;

    const schedule = () => {
      const remaining = nextAt - Date.now();
      if (remaining <= 0) {
        setNowMs(Date.now());
        return;
      }
      timer = window.setTimeout(schedule, Math.min(remaining, MAX_TIMEOUT_MS));
    };

    timer = window.setTimeout(schedule, Math.max(1, Math.min(nextAt - Date.now(), MAX_TIMEOUT_MS)));

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        setNowMs(Date.now());
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      if (timer !== undefined) window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [enabled, meetings, nowMs]);

  return nowMs;
}
