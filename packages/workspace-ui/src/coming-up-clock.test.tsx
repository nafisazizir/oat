// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  isMeetingActive,
  isMeetingInProgress,
  nextMeetingBoundaryMs,
  useUpcomingClock,
} from './coming-up-clock.ts';

afterEach(() => {
  vi.useRealTimers();
});

describe('coming-up-clock helpers', () => {
  const meeting = {
    start: '2026-12-07T10:00:00.000Z',
    end: '2026-12-07T10:30:00.000Z',
  };
  const startMs = Date.parse(meeting.start);
  const endMs = Date.parse(meeting.end);

  it('tracks in-progress as [start, end) and active as (-inf, end)', () => {
    expect(isMeetingInProgress(meeting, startMs - 1)).toBe(false);
    expect(isMeetingInProgress(meeting, startMs)).toBe(true);
    expect(isMeetingInProgress(meeting, endMs - 1)).toBe(true);
    expect(isMeetingInProgress(meeting, endMs)).toBe(false);

    expect(isMeetingActive(meeting, endMs - 1)).toBe(true);
    expect(isMeetingActive(meeting, endMs)).toBe(false);
  });

  it('picks the earliest future start, end, or local midnight boundary', () => {
    expect(nextMeetingBoundaryMs([meeting], startMs - 5_000)).toBe(startMs);
    expect(nextMeetingBoundaryMs([meeting], startMs)).toBe(endMs);
    const afterEnd = nextMeetingBoundaryMs([meeting], endMs);
    expect(afterEnd).toBeGreaterThan(endMs);
    expect(new Date(afterEnd).getHours()).toBe(0);
    expect(new Date(afterEnd).getMinutes()).toBe(0);
  });
});

describe('useUpcomingClock', () => {
  it('ticks at start and end boundaries and re-syncs when the tab becomes visible', () => {
    vi.useFakeTimers();
    const t0 = Date.parse('2026-12-07T09:59:50.000Z');
    vi.setSystemTime(t0);

    const meetings = [
      {
        start: new Date(t0 + 10_000).toISOString(),
        end: new Date(t0 + 25_000).toISOString(),
      },
    ];

    const { result } = renderHook(() => useUpcomingClock(meetings));
    expect(result.current).toBe(t0);
    expect(isMeetingInProgress(meetings[0]!, result.current)).toBe(false);

    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(result.current).toBe(t0 + 10_000);
    expect(isMeetingInProgress(meetings[0]!, result.current)).toBe(true);

    act(() => {
      vi.advanceTimersByTime(15_000);
    });
    expect(result.current).toBe(t0 + 25_000);
    expect(isMeetingInProgress(meetings[0]!, result.current)).toBe(false);
    expect(isMeetingActive(meetings[0]!, result.current)).toBe(false);

    // Simulating wake from sleep / tab return: visibilitychange catches up immediately.
    const later = t0 + 600_000;
    vi.setSystemTime(later);
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'visible',
    });
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(result.current).toBe(later);
  });
});
