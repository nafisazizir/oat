import { describe, expect, it } from 'vitest';

import {
  decodeSearchCursor,
  encodeSearchCursor,
  formatTimestamp,
  highlightParts,
  searchPageHref,
  transcriptHref,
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
    served: 40,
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

  it('rejects junk, legacy offsets and cursors past the cap', () => {
    const raw = (value: unknown) => btoa(JSON.stringify(value));
    expect(decodeSearchCursor('o40')).toBeNull();
    expect(decodeSearchCursor('%%%')).toBeNull();
    expect(decodeSearchCursor(raw('x'))).toBeNull();
    expect(decodeSearchCursor(encodeSearchCursor({ ...cursor, served: 5000 }))).toBeNull();
    expect(
      decodeSearchCursor(encodeSearchCursor({ ...cursor, updatedAt: 'yesterday' })),
    ).toBeNull();
    expect(
      decodeSearchCursor(raw({ n: 20, t: 1, r: 'x', u: cursor.updatedAt, i: 'a' })),
    ).toBeNull();
  });
});

describe('formatting', () => {
  it('formats recording offsets', () => {
    expect(formatTimestamp(0)).toBe('0:00');
    expect(formatTimestamp(65_400)).toBe('1:05');
    expect(formatTimestamp(3_723_000)).toBe('1:02:03');
  });

  it('builds hrefs', () => {
    expect(transcriptHref({ documentId: 'd1', startMs: 65_400 })).toBe('/d/d1?t=65');
    expect(searchPageHref('a & b')).toBe('/search?q=a+%26+b');
    expect(searchPageHref('x', 'transcripts')).toBe('/search?q=x&tab=transcripts');
  });
});
