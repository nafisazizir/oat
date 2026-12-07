/**
 * Search wire shapes (`GET /api/search`) and pure helpers shared by the server, the ⌘K palette and the
 * `/search` page. Highlights arrive as safe HTML whose only markup is `<mark>` (escaped by `@oat/db`);
 * the UI never injects it as HTML, it splits it into text parts with {@link highlightParts}.
 */
import type { TranscriptHit } from '@oat/services/dto/search';
export { SEARCH_TYPES } from '@oat/services/dto/search';
export type {
  SearchType,
  NoteHit,
  TranscriptHit,
  SearchSection,
  SearchResponse,
} from '@oat/services/dto/search';

export const MAX_SEARCH_QUERY_LENGTH = 200;
export const SEARCH_QUERY_TOO_LONG_MESSAGE = `Search queries can be up to ${MAX_SEARCH_QUERY_LENGTH} characters.`;
export const MAX_SEARCH_OFFSET = 1000;

export function searchResultCount(count: number, type: 'notes' | 'transcripts', more = false) {
  const noun = type === 'notes' ? 'note' : 'transcript line';
  return `${count}${more ? ' more' : ''} ${noun}${count === 1 ? '' : 's'}`;
}

/**
 * Where a page ended (opaque to clients): how many rows were served so far (capped at
 * {@link MAX_SEARCH_OFFSET}), the first page's time, and the last row's sort key. `startMs` is set for
 * transcript pages only.
 */
export type SearchCursor = {
  served: number;
  asOf: number;
  rank: number;
  updatedAt: string;
  id: string;
  startMs?: number;
};

const base64url = (s: string) =>
  btoa(String.fromCharCode(...new TextEncoder().encode(s)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

const fromBase64url = (s: string) =>
  new TextDecoder('utf-8', { fatal: true }).decode(
    Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)),
  );

export function encodeSearchCursor(cursor: SearchCursor): string {
  const { served, asOf, rank, updatedAt, id, startMs } = cursor;
  return base64url(
    JSON.stringify({ n: served, t: asOf, r: rank, u: updatedAt, i: id, s: startMs }),
  );
}

/** `updated_at` with microseconds, as `@oat/db` keys it. */
const UPDATED_AT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;

const isCount = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;

/** The cursor's contents, or `null` when it is malformed or past the offset cap. */
export function decodeSearchCursor(cursor: string): SearchCursor | null {
  let raw: unknown;
  try {
    raw = JSON.parse(fromBase64url(cursor));
  } catch {
    return null;
  }
  if (typeof raw !== 'object' || raw === null) return null;
  const { n, t, r, u, i, s } = raw as Record<string, unknown>;
  if (
    !isCount(n) ||
    n > MAX_SEARCH_OFFSET ||
    !isCount(t) ||
    typeof r !== 'number' ||
    !Number.isFinite(r) ||
    typeof u !== 'string' ||
    !UPDATED_AT.test(u) ||
    typeof i !== 'string' ||
    !(s === undefined || isCount(s))
  ) {
    return null;
  }
  return {
    served: n,
    asOf: t,
    rank: r,
    updatedAt: u,
    id: i,
    ...(s === undefined ? {} : { startMs: s }),
  };
}

const ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"' };
const unescape = (s: string) => s.replace(/&(amp|lt|gt|quot);/g, (e) => ENTITIES[e]!);

export type HighlightPart = { text: string; mark: boolean };

/**
 * Safe highlight HTML → text parts. Only `<mark>`/`</mark>` are treated as markup; everything else is
 * text (entities decoded, React escapes it again on render).
 */
export function highlightParts(html: string): HighlightPart[] {
  const parts: HighlightPart[] = [];
  let mark = false;
  for (const piece of html.split(/(<mark>|<\/mark>)/)) {
    if (piece === '<mark>') mark = true;
    else if (piece === '</mark>') mark = false;
    else if (piece) parts.push({ text: unescape(piece), mark });
  }
  return parts;
}

/** Recording offset as `m:ss` (or `h:mm:ss`). */
export function formatTimestamp(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

/** Where a transcript hit opens: its meeting note, at the segment's time (seconds). */
export function transcriptHref(
  hit: Pick<TranscriptHit, 'documentId' | 'startMs'>,
): `/d/${string}?t=${number}` {
  return `/d/${hit.documentId}?t=${Math.floor(hit.startMs / 1000)}`;
}

export function searchPageHref(query: string, tab?: 'notes' | 'transcripts'): `/search?${string}` {
  const params = new URLSearchParams({ q: query });
  if (tab && tab !== 'notes') params.set('tab', tab);
  return `/search?${params.toString()}`;
}
