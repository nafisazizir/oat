import { describe, expect, it } from 'vitest';

import {
  decodeSearchCursor,
  encodeSearchCursor,
  formatTimestamp,
  highlightParts,
  searchPageHref,
  transcriptHitTarget,
} from './helpers';

describe('highlightParts', () => {
  it('splits on <mark> and decodes entities as text', () => {
    expect(highlightParts('a &lt;b&gt; <mark>c &amp; d</mark> &quot;e&quot;')).toEqual([
      { text: 'a <b> ', mark: false },
      { text: 'c & d', mark: true },
      { text: ' "e"', mark: false },
    ]);
  });

  it('treats anything that is not exactly <mark> as text', () => {
    expect(highlightParts('<img src=x onerror=alert(1)><mark class="x">y')).toEqual([
      { text: '<img src=x onerror=alert(1)><mark class="x">y', mark: false },
    ]);
  });

  it('does not double-decode', () => {
    expect(highlightParts('&amp;lt;')).toEqual([{ text: '&lt;', mark: false }]);
  });
});

describe('cursors', () => {
  const cursor = {
    asOf: 1_796_600_000_000,
    rank: 0.1234567890123456,
    updatedAt: '2026-12-07T09:37:00.123456Z',
    id: '019af0c2-4e1d-7c3a-9b2e-5f6a7b8c9d0e',
  };

  it('round-trips the sort key exactly and stays URL-safe', () => {
    for (const c of [cursor, { ...cursor, startMs: 125_000, id: 'clïent-ségment' }]) {
      const encoded = encodeSearchCursor(c);
      expect(encoded).toMatch(/^[\w-]+$/);
      expect(decodeSearchCursor(encoded)).toEqual(c);
    }
  });

  it('rejects junk and legacy offsets', () => {
    const raw = (value: unknown) => btoa(JSON.stringify(value));
    expect(decodeSearchCursor('o40')).toBeNull();
    expect(decodeSearchCursor('%%%')).toBeNull();
    expect(decodeSearchCursor(raw('x'))).toBeNull();
    expect(
      decodeSearchCursor(encodeSearchCursor({ ...cursor, updatedAt: 'yesterday' })),
    ).toBeNull();
    expect(decodeSearchCursor(raw({ t: 1, r: 'x', u: cursor.updatedAt, i: 'a' }))).toBeNull();
  });
});

describe('formatting', () => {
  it('formats recording offsets', () => {
    expect(formatTimestamp(0)).toBe('0:00');
    expect(formatTimestamp(65_400)).toBe('1:05');
    expect(formatTimestamp(3_723_000)).toBe('1:02:03');
  });

  it('builds hrefs', () => {
    expect(searchPageHref('a & b')).toBe('/search?q=a+%26+b');
    expect(searchPageHref('x', 'transcripts')).toBe('/search?q=x&tab=transcripts');
  });
});

it('keeps distinct segment identities and fallback times for hits within the same second', () => {
  expect(
    [
      { id: 'first', documentId: 'd1', startMs: 30_050 },
      { id: 'second', documentId: 'd1', startMs: 30_650 },
    ].map(transcriptHitTarget),
  ).toEqual([
    { kind: 'document', id: 'd1', timeMs: 30_050, segmentId: 'first' },
    { kind: 'document', id: 'd1', timeMs: 30_650, segmentId: 'second' },
  ]);
});
