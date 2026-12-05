import { describe, expect, it } from 'vitest';

import { blockHref, clock, cssString, focusedLine, parseDeepLink, segmentHref } from './transcript';

const lines = [
  { id: 'a', startMs: 0 },
  { id: 'b', startMs: 5_000 },
  { id: 'c', startMs: 12_000 },
];

describe('parseDeepLink', () => {
  it('reads t, seg and block', () => {
    expect(parseDeepLink({ t: '65', seg: 'abc-1', block: 'b_2' })).toEqual({
      t: 65,
      seg: 'abc-1',
      block: 'b_2',
    });
  });

  it('drops malformed values', () => {
    expect(parseDeepLink({ t: '-1', seg: 'a b', block: '<x>' })).toEqual({});
    expect(parseDeepLink({ t: ['7', '9'] })).toEqual({ t: 7 });
  });
});

describe('focusedLine', () => {
  it('prefers the segment, then the line spoken at t', () => {
    expect(focusedLine(lines, { seg: 'c', t: 1 })).toBe('c');
    expect(focusedLine(lines, { seg: 'gone', t: 6 })).toBe('b');
    expect(focusedLine(lines, { t: 100 })).toBe('c');
    expect(focusedLine(lines, {})).toBeUndefined();
    expect(focusedLine([], { t: 3 })).toBeUndefined();
  });

  it('does not silently fall back to a boundary line when the transcript is windowed', () => {
    const window = [
      { id: 's-2', startMs: 2_000 },
      { id: 's-3', startMs: 3_000 },
      { id: 's-4', startMs: 4_000 },
    ];
    // Target segment outside a truncated tail must not silently highlight the last loaded line.
    expect(focusedLine(window, { seg: 's-5', t: 5 }, { hasAfter: true })).toBeUndefined();
    // Timestamp at or past the last loaded line when more lines follow is ambiguous.
    expect(focusedLine(window, { t: 5 }, { hasAfter: true })).toBeUndefined();
    expect(focusedLine(window, { t: 4 }, { hasAfter: true })).toBeUndefined();
    // Timestamp strictly before the last loaded line still resolves within the window.
    expect(focusedLine(window, { t: 3 }, { hasAfter: true })).toBe('s-3');
    // Timestamp before the first loaded line when earlier lines exist must not clamp to the first line.
    expect(focusedLine(window, { t: 1 }, { hasBefore: true })).toBeUndefined();
    // Target segment present inside the window always resolves.
    expect(focusedLine(window, { seg: 's-4', t: 4 }, { hasBefore: true, hasAfter: false })).toBe(
      's-4',
    );
  });
});

describe('links', () => {
  it('builds deep links', () => {
    expect(segmentHref('d1', 65_400, 's 1')).toBe('/d/d1?t=65&seg=s%201');
    expect(blockHref('d1', 'b1')).toBe('/d/d1?block=b1');
  });

  it('formats clock times', () => {
    expect(clock(65_400)).toBe('1:05');
    expect(clock(3_725_000)).toBe('1:02:05');
  });
});

describe('cssString', () => {
  it('quotes ids for attribute selectors, escaping what could break out', () => {
    expect(cssString('b-1')).toBe('"b-1"');
    expect(cssString('a"]{x}\\')).toBe('"a\\"]{x}\\\\"');
    expect(cssString('a\nb')).toBe('"a b"');
    expect(cssString('</style>')).toBe('"\\3c /style>"');
  });
});
