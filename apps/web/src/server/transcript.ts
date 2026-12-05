import 'server-only';

import { type Db, meeting, transcriptSegment } from '@oat/db';
import type { TranscriptWindow } from '@oat/services/dto/meeting';
import { and, asc, count, desc, eq, gt, gte, lt, lte, or } from 'drizzle-orm';

import type { DeepLinkFocus, TranscriptLine } from '@/lib/transcript';

import type { Actor } from './actor';
import { getDocument } from './documents';

/** Longest transcript slice loaded in one request (a few hours of speech). */
export const MAX_LINES = 5000;

export type TranscriptCursor = {
  startMs: number;
  id: string;
};

export type TranscriptSlice = {
  lines: TranscriptLine[];
  window: TranscriptWindow;
};

export type TranscriptQueryOptions = {
  /** Only lines starting at or after this (ms): what's new since the last poll. */
  afterMs?: number;
  /** Center the loaded window around a deep-linked segment or timestamp (seconds). */
  focus?: DeepLinkFocus;
  /** Load a page strictly before this cursor (paging backward). */
  before?: TranscriptCursor;
  /** Load a page strictly after this cursor (paging forward). */
  after?: TranscriptCursor;
  /** Maximum lines to return (clamped to MAX_LINES). */
  limit?: number;
};

const segmentColumns = {
  id: transcriptSegment.id,
  source: transcriptSegment.source,
  speakerLabel: transcriptSegment.speakerLabel,
  startMs: transcriptSegment.startMs,
  text: transcriptSegment.text,
};

type SegmentRow = {
  id: string;
  source: 'mic' | 'system';
  speakerLabel: string | null;
  startMs: number;
  text: string;
};

function toLine(s: SegmentRow): TranscriptLine {
  return {
    id: s.id,
    source: s.source,
    speaker: s.source === 'mic' ? 'Me' : s.speakerLabel?.trim() || 'Them',
    startMs: s.startMs,
    text: s.text,
  };
}

function strictlyBefore(cursor: TranscriptCursor) {
  return or(
    lt(transcriptSegment.startMs, cursor.startMs),
    and(eq(transcriptSegment.startMs, cursor.startMs), lt(transcriptSegment.id, cursor.id)),
  );
}

function strictlyAfter(cursor: TranscriptCursor) {
  return or(
    gt(transcriptSegment.startMs, cursor.startMs),
    and(eq(transcriptSegment.startMs, cursor.startMs), gt(transcriptSegment.id, cursor.id)),
  );
}

const finalLines = (meetingId: string) =>
  and(eq(transcriptSegment.meetingId, meetingId), eq(transcriptSegment.isFinal, true));

/** The reader's line count without loading the text (the caller has checked read access). */
export async function transcriptLineCount(db: Db, meetingId: string): Promise<number> {
  const slice = db
    .select({ id: transcriptSegment.id })
    .from(transcriptSegment)
    .where(finalLines(meetingId))
    .limit(MAX_LINES)
    .as('transcript_slice');
  const [row] = await db.select({ total: count() }).from(slice);
  return row?.total ?? 0;
}

/**
 * The final transcript of a meeting note, for the document page's transcript reader (6.4: citation and search
 * deep links `?t=<seconds>&seg=<id>`). Read access is checked through the documents API (`getDocument`: 404
 * when the actor can't read it); a page or a meeting without a recording has no transcript (`null`).
 */
export async function loadTranscript(
  db: Db,
  actor: Actor,
  documentId: string,
  focus?: DeepLinkFocus,
): Promise<TranscriptLine[] | null> {
  const doc = await getDocument(db, actor, documentId);
  if (doc.kind !== 'meeting') return null;
  const [meet] = await db
    .select({ id: meeting.id })
    .from(meeting)
    .where(eq(meeting.documentId, doc.id));
  if (!meet) return null;
  const slice = await transcriptWindow(db, meet.id, focus ? { focus } : {});
  return slice.lines;
}

/**
 * A bounded slice of a meeting's final transcript in time order (the caller has checked read access to its
 * note), along with `hasBefore` / `hasAfter` boundary flags so callers know when more lines exist.
 */
export async function transcriptWindow(
  db: Db,
  meetingId: string,
  opts: TranscriptQueryOptions = {},
): Promise<TranscriptSlice> {
  const limit = Math.max(1, Math.min(opts.limit ?? MAX_LINES, MAX_LINES));
  const base = and(eq(transcriptSegment.meetingId, meetingId), eq(transcriptSegment.isFinal, true));

  // Paging backward strictly before a cursor.
  if (opts.before) {
    const rows = await db
      .select(segmentColumns)
      .from(transcriptSegment)
      .where(and(base, strictlyBefore(opts.before)))
      .orderBy(desc(transcriptSegment.startMs), desc(transcriptSegment.id))
      .limit(limit + 1);
    const hasBefore = rows.length > limit;
    const slice = rows.slice(0, limit).reverse();
    return { lines: slice.map(toLine), window: { hasBefore, hasAfter: true } };
  }

  // Paging forward strictly after a cursor.
  if (opts.after) {
    const rows = await db
      .select(segmentColumns)
      .from(transcriptSegment)
      .where(and(base, strictlyAfter(opts.after)))
      .orderBy(asc(transcriptSegment.startMs), asc(transcriptSegment.id))
      .limit(limit + 1);
    const hasAfter = rows.length > limit;
    const slice = rows.slice(0, limit);
    return { lines: slice.map(toLine), window: { hasBefore: true, hasAfter } };
  }

  // Deep-link window centered on the requested segment or timestamp.
  if (opts.focus && (opts.focus.seg !== undefined || opts.focus.t !== undefined)) {
    let anchor: SegmentRow | undefined;
    if (opts.focus.seg) {
      [anchor] = await db
        .select(segmentColumns)
        .from(transcriptSegment)
        .where(and(base, eq(transcriptSegment.id, opts.focus.seg)))
        .limit(1);
    }
    if (!anchor && opts.focus.t !== undefined) {
      const at = Math.floor(opts.focus.t * 1000);
      [anchor] = await db
        .select(segmentColumns)
        .from(transcriptSegment)
        .where(and(base, lte(transcriptSegment.startMs, at)))
        .orderBy(desc(transcriptSegment.startMs), desc(transcriptSegment.id))
        .limit(1);
      if (!anchor) {
        [anchor] = await db
          .select(segmentColumns)
          .from(transcriptSegment)
          .where(base)
          .orderBy(asc(transcriptSegment.startMs), asc(transcriptSegment.id))
          .limit(1);
      }
    }
    if (anchor) {
      const halfBefore = Math.floor((limit - 1) / 2);
      const halfAfter = limit - 1 - halfBefore;
      const cursor: TranscriptCursor = { startMs: anchor.startMs, id: anchor.id };
      let [beforeRows, afterRows] = await Promise.all([
        halfBefore > 0
          ? db
              .select(segmentColumns)
              .from(transcriptSegment)
              .where(and(base, strictlyBefore(cursor)))
              .orderBy(desc(transcriptSegment.startMs), desc(transcriptSegment.id))
              .limit(halfBefore + 1)
          : Promise.resolve([] as SegmentRow[]),
        halfAfter > 0
          ? db
              .select(segmentColumns)
              .from(transcriptSegment)
              .where(and(base, strictlyAfter(cursor)))
              .orderBy(asc(transcriptSegment.startMs), asc(transcriptSegment.id))
              .limit(halfAfter + 1)
          : Promise.resolve([] as SegmentRow[]),
      ]);
      // If one side ran out before its half-budget, give the unused slots to the other side so
      // transcripts at or under `limit` always load in full regardless of where the deep link lands.
      let beforeBudget = halfBefore;
      let afterBudget = halfAfter;
      if (afterRows.length < halfAfter && beforeRows.length > halfBefore) {
        beforeBudget = limit - 1 - afterRows.length;
        beforeRows = await db
          .select(segmentColumns)
          .from(transcriptSegment)
          .where(and(base, strictlyBefore(cursor)))
          .orderBy(desc(transcriptSegment.startMs), desc(transcriptSegment.id))
          .limit(beforeBudget + 1);
      } else if (beforeRows.length < halfBefore && afterRows.length > halfAfter) {
        afterBudget = limit - 1 - beforeRows.length;
        afterRows = await db
          .select(segmentColumns)
          .from(transcriptSegment)
          .where(and(base, strictlyAfter(cursor)))
          .orderBy(asc(transcriptSegment.startMs), asc(transcriptSegment.id))
          .limit(afterBudget + 1);
      }
      const hasBefore = beforeRows.length > beforeBudget;
      const hasAfter = afterRows.length > afterBudget;
      const combined = [
        ...beforeRows.slice(0, beforeBudget).reverse(),
        anchor,
        ...afterRows.slice(0, afterBudget),
      ];
      return { lines: combined.map(toLine), window: { hasBefore, hasAfter } };
    }
  }

  // Default head load, or live-polling tail (`afterMs`).
  const rows = await db
    .select(segmentColumns)
    .from(transcriptSegment)
    .where(
      and(
        base,
        opts.afterMs === undefined ? undefined : gte(transcriptSegment.startMs, opts.afterMs),
      ),
    )
    .orderBy(asc(transcriptSegment.startMs), asc(transcriptSegment.id))
    .limit(limit + 1);
  const hasAfter = rows.length > limit;
  return {
    lines: rows.slice(0, limit).map(toLine),
    window: { hasBefore: false, hasAfter },
  };
}

/** A meeting's final transcript in time order (the caller has checked read access to its note). */
export async function transcriptLines(
  db: Db,
  meetingId: string,
  /** Only lines starting at or after this (ms): what's new since the last poll. */
  afterMs?: number,
): Promise<TranscriptLine[]> {
  const slice = await transcriptWindow(db, meetingId, afterMs === undefined ? {} : { afterMs });
  return slice.lines;
}
